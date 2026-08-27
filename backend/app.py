from __future__ import annotations

import hashlib, json, os, re, secrets, sqlite3, time, uuid
from collections import defaultdict
from pathlib import Path

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import Depends, FastAPI, Header, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel

from .crossword import Candidate, build, normalize

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
DB = Path(os.getenv("PENCIL_GRID_DB", DATA / "pencil-grid.sqlite3"))
DATA.mkdir(exist_ok=True)
DB.parent.mkdir(parents=True, exist_ok=True)
SECRET_PATH = Path(os.getenv("PENCIL_GRID_JWT_SECRET_FILE", DB.parent / "jwt-secret"))
if SECRET_PATH.exists():
    JWT_SECRET = SECRET_PATH.read_text().strip()
else:
    JWT_SECRET = secrets.token_urlsafe(64)
    SECRET_PATH.write_text(JWT_SECRET)
    SECRET_PATH.chmod(0o600)
PASSWORDS = PasswordHasher()
AUTH = HTTPBearer(auto_error=False)
app = FastAPI(title="Pencil & Grid API", version="1.0.0")
app.add_middleware(CORSMiddleware, allow_origins=["https://jens246.github.io", "http://localhost:3000", "http://localhost:3001", "http://localhost:3002"], allow_origin_regex=r"https?://(localhost|127\.0\.0\.1)(:\d+)?", allow_methods=["*"], allow_headers=["*"])

class GenerateRequest(BaseModel):
    topic: str
    size: str = "M"
    difficulty: str = "Easy"
    audience: str = "Adult / general"
    method: str = "topic"
    words: str = ""
    material: str = ""
    clueStyle: str = "Mixed"
    remixSeed: int | None = None
    aiCandidates: list[dict] = []

class ClueRequest(BaseModel):
    entryId: str
    action: str

class Credentials(BaseModel):
    username: str
    password: str

class RefreshRequest(BaseModel):
    refresh: str

class PasswordRequest(BaseModel):
    currentPassword: str
    newPassword: str

class SessionRequest(BaseModel):
    label: str = ""

def db():
    connection = sqlite3.connect(DB)
    connection.row_factory = sqlite3.Row
    return connection

@app.on_event("startup")
def startup():
    with db() as conn:
        conn.execute("CREATE TABLE IF NOT EXISTS puzzles (id TEXT PRIMARY KEY, data TEXT NOT NULL, edit_hash TEXT NOT NULL, visibility TEXT NOT NULL, updated REAL NOT NULL, plays INTEGER NOT NULL DEFAULT 0)")
        columns={row[1] for row in conn.execute("PRAGMA table_info(puzzles)")}
        if "owner_id" not in columns: conn.execute("ALTER TABLE puzzles ADD COLUMN owner_id INTEGER")
        conn.execute("CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL COLLATE NOCASE UNIQUE, password_hash TEXT NOT NULL, created REAL NOT NULL)")
        conn.execute("CREATE TABLE IF NOT EXISTS revoked_tokens (jti TEXT PRIMARY KEY, expires REAL NOT NULL)")
        conn.execute("CREATE TABLE IF NOT EXISTS login_failures (username TEXT PRIMARY KEY COLLATE NOCASE, attempts INTEGER NOT NULL DEFAULT 0, locked_until REAL NOT NULL DEFAULT 0)")
        conn.execute("CREATE TABLE IF NOT EXISTS live_sessions (id TEXT PRIMARY KEY, puzzle_id TEXT NOT NULL, owner_id INTEGER NOT NULL, label TEXT NOT NULL, state TEXT NOT NULL DEFAULT '{}', created REAL NOT NULL, updated REAL NOT NULL, active INTEGER NOT NULL DEFAULT 1)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_puzzles_owner_updated ON puzzles(owner_id, updated DESC)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_puzzles_public_updated ON puzzles(visibility, updated DESC) WHERE visibility='public'")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_sessions_puzzle_created ON live_sessions(puzzle_id, created DESC)")
        conn.execute("DELETE FROM revoked_tokens WHERE expires < ?",(time.time(),))
        conn.execute("PRAGMA optimize")

def token_hash(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()

def clean_username(value: str) -> str:
    username=value.strip()
    if not re.fullmatch(r"[A-Za-z0-9_.-]{3,40}",username):
        raise HTTPException(422,"Use 3–40 letters, numbers, dots, dashes, or underscores for your username.")
    return username

def validate_password(password: str, username: str = "") -> None:
    if len(password) < 12: raise HTTPException(422,"Use a password of at least 12 characters.")
    if password.isdigit(): raise HTTPException(422,"Your password cannot be entirely numeric.")
    if username and username.lower() in password.lower(): raise HTTPException(422,"Your password is too similar to your username.")

def issue_token(user: sqlite3.Row | dict, kind: str, seconds: int) -> str:
    now=int(time.time())
    return jwt.encode({"sub":str(user["id"]),"username":user["username"],"kind":kind,"jti":secrets.token_urlsafe(18),"iat":now,"exp":now+seconds},JWT_SECRET,algorithm="HS256")

def issue_pair(user: sqlite3.Row | dict) -> dict:
    return {"access":issue_token(user,"access",15*60),"refresh":issue_token(user,"refresh",30*24*60*60),"user":{"id":user["id"],"username":user["username"]}}

def decode_token(token: str, kind: str) -> dict:
    try: payload=jwt.decode(token,JWT_SECRET,algorithms=["HS256"])
    except jwt.ExpiredSignatureError: raise HTTPException(401,"Your session has expired.")
    except jwt.PyJWTError: raise HTTPException(401,"Invalid session.")
    if payload.get("kind") != kind: raise HTTPException(401,"Invalid session type.")
    with db() as conn: revoked=conn.execute("SELECT 1 FROM revoked_tokens WHERE jti=?",(payload.get("jti"),)).fetchone()
    if revoked: raise HTTPException(401,"This session has been signed out.")
    return payload

def current_user(credentials: HTTPAuthorizationCredentials | None = Depends(AUTH)) -> sqlite3.Row:
    if not credentials: raise HTTPException(401,"Please sign in.")
    payload=decode_token(credentials.credentials,"access")
    with db() as conn: user=conn.execute("SELECT id,username,password_hash FROM users WHERE id=?",(payload["sub"],)).fetchone()
    if not user: raise HTTPException(401,"Account not found.")
    return user

def optional_user(authorization: str = Header(default="")):
    if not authorization.startswith("Bearer "): return None
    try:
        payload=decode_token(authorization[7:],"access")
        with db() as conn: return conn.execute("SELECT id,username FROM users WHERE id=?",(payload["sub"],)).fetchone()
    except HTTPException: return None

@app.post("/api/auth/register")
def register(payload: Credentials):
    username=clean_username(payload.username);validate_password(payload.password,username)
    try:
        with db() as conn:
            cursor=conn.execute("INSERT INTO users(username,password_hash,created) VALUES(?,?,?)",(username,PASSWORDS.hash(payload.password),time.time()))
            user={"id":cursor.lastrowid,"username":username}
    except sqlite3.IntegrityError: raise HTTPException(409,"That username is already taken.")
    return issue_pair(user)

@app.post("/api/auth/login")
def login(payload: Credentials):
    username=clean_username(payload.username)
    with db() as conn:
        failure=conn.execute("SELECT attempts,locked_until FROM login_failures WHERE username=?",(username,)).fetchone()
        if failure and failure["locked_until"] > time.time(): raise HTTPException(429,"Too many attempts. Try again in an hour.")
        user=conn.execute("SELECT id,username,password_hash FROM users WHERE username=?",(username,)).fetchone()
    valid=False
    if user:
        try: valid=PASSWORDS.verify(user["password_hash"],payload.password)
        except VerifyMismatchError: valid=False
    if not valid:
        with db() as conn:
            attempts=(failure["attempts"] if failure else 0)+1;locked=time.time()+3600 if attempts>=5 else 0
            conn.execute("INSERT INTO login_failures(username,attempts,locked_until) VALUES(?,?,?) ON CONFLICT(username) DO UPDATE SET attempts=excluded.attempts,locked_until=excluded.locked_until",(username,attempts,locked))
        raise HTTPException(401,"Incorrect username or password.")
    with db() as conn: conn.execute("DELETE FROM login_failures WHERE username=?",(username,))
    return issue_pair(user)

@app.post("/api/auth/refresh")
def refresh(payload: RefreshRequest):
    token=decode_token(payload.refresh,"refresh")
    with db() as conn:
        conn.execute("INSERT OR IGNORE INTO revoked_tokens(jti,expires) VALUES(?,?)",(token["jti"],token["exp"]))
        user=conn.execute("SELECT id,username FROM users WHERE id=?",(token["sub"],)).fetchone()
    if not user: raise HTTPException(401,"Account not found.")
    return issue_pair(user)

@app.post("/api/auth/logout")
def logout(payload: RefreshRequest):
    try: token=decode_token(payload.refresh,"refresh")
    except HTTPException: return {"ok":True}
    with db() as conn: conn.execute("INSERT OR IGNORE INTO revoked_tokens(jti,expires) VALUES(?,?)",(token["jti"],token["exp"]))
    return {"ok":True}

@app.get("/api/auth/me")
def me(user=Depends(current_user)): return {"id":user["id"],"username":user["username"]}

@app.post("/api/auth/change-password")
def change_password(payload: PasswordRequest,user=Depends(current_user)):
    try: PASSWORDS.verify(user["password_hash"],payload.currentPassword)
    except VerifyMismatchError: raise HTTPException(400,"Your current password is incorrect.")
    validate_password(payload.newPassword,user["username"])
    with db() as conn: conn.execute("UPDATE users SET password_hash=? WHERE id=?",(PASSWORDS.hash(payload.newPassword),user["id"]))
    return {"ok":True}

def title_for(topic: str) -> str:
    clean = re.sub(r"\s+", " ", topic).strip()
    return clean.title() if len(clean) < 42 else clean[:39].rstrip() + "…"

def candidates(req: GenerateRequest):
    if not req.aiCandidates:
        raise ValueError("AI-generated puzzles require candidate words from Gemini.")
    return [Candidate(str(item.get("answer","")),str(item.get("clue","")),bool(item.get("required"))) for item in req.aiCandidates]

def public_copy(data: dict):
    copy=json.loads(json.dumps(data));copy.pop("editToken",None);return copy

@app.get("/api/health")
def health(): return {"ok": True, "service":"pencil-grid"}

@app.post("/api/generate")
def generate(req: GenerateRequest,user=Depends(current_user)):
    try: structure=build(candidates(req),req.size,req.remixSeed or secrets.randbits(32))
    except ValueError as error: raise HTTPException(422,str(error))
    now=time.strftime("%Y-%m-%dT%H:%M:%SZ",time.gmtime());puzzle_id=str(uuid.uuid4())
    article="an" if req.difficulty.lower()[:1] in "aeiou" else "a"
    puzzle={"id":puzzle_id,"title":title_for(req.topic),"description":f"{article.title()} {req.difficulty.lower()} crossword about {req.topic}.","topic":req.topic,"size":req.size,"difficulty":req.difficulty,"clueStyle":req.clueStyle,"method":req.method,**structure,"visibility":"private","playMode":"individual","options":{"letterCheck":True,"wordCheck":True,"puzzleCheck":True,"hints":True,"revealLetter":True,"revealWord":True,"immediateErrors":False,"timer":True},"creatorName":user["username"],"createdAt":now,"updatedAt":now,"playCount":0}
    with db() as conn: conn.execute("INSERT INTO puzzles(id,data,edit_hash,visibility,updated,plays,owner_id) VALUES(?,?,?,?,?,0,?)",(puzzle_id,json.dumps(puzzle),"","private",time.time(),user["id"]))
    return puzzle

@app.get("/api/puzzles/{puzzle_id}")
def get_puzzle(puzzle_id: str,user=Depends(optional_user)):
    with db() as conn: row=conn.execute("SELECT * FROM puzzles WHERE id=?",(puzzle_id,)).fetchone()
    if not row: raise HTTPException(404,"Puzzle not found")
    owner=bool(user and row["owner_id"]==user["id"])
    if row["visibility"] == "private" and not owner: raise HTTPException(404,"This puzzle is private")
    data=json.loads(row["data"]);data["playCount"]=row["plays"]
    if not owner:
        with db() as conn: conn.execute("UPDATE puzzles SET plays=plays+1 WHERE id=?",(puzzle_id,))
        return public_copy(data)
    return data

@app.put("/api/puzzles/{puzzle_id}")
def save_puzzle(puzzle_id: str, payload: dict,user=Depends(current_user)):
    with db() as conn: row=conn.execute("SELECT owner_id FROM puzzles WHERE id=?",(puzzle_id,)).fetchone()
    if not row or row["owner_id"]!=user["id"]: raise HTTPException(403,"This puzzle belongs to another account.")
    payload["id"]=puzzle_id;payload.pop("editToken",None);payload["creatorName"]=user["username"];payload["updatedAt"]=time.strftime("%Y-%m-%dT%H:%M:%SZ",time.gmtime());visibility=payload.get("visibility","private")
    with db() as conn: conn.execute("UPDATE puzzles SET data=?,visibility=?,updated=? WHERE id=?",(json.dumps(payload),visibility,time.time(),puzzle_id))
    return payload

@app.get("/api/puzzles")
def list_mine(user=Depends(current_user)):
    with db() as conn: rows=conn.execute("SELECT data,plays FROM puzzles WHERE owner_id=? ORDER BY updated DESC",(user["id"],)).fetchall()
    result=[]
    for row in rows:
        data=json.loads(row["data"]);data["playCount"]=row["plays"];result.append(data)
    return result

@app.get("/api/public/puzzles")
def list_public():
    with db() as conn: rows=conn.execute("SELECT data,plays FROM puzzles WHERE visibility='public' ORDER BY updated DESC LIMIT 100").fetchall()
    result=[]
    for row in rows:
        data=public_copy(json.loads(row["data"]));data["playCount"]=row["plays"];result.append(data)
    return result

@app.post("/api/puzzles/{puzzle_id}/clue")
def revise_clue(puzzle_id: str, req: ClueRequest,user=Depends(current_user)):
    with db() as conn: row=conn.execute("SELECT data,owner_id FROM puzzles WHERE id=?",(puzzle_id,)).fetchone()
    if not row or row["owner_id"]!=user["id"]: raise HTTPException(403,"This puzzle belongs to another account.")
    puzzle=json.loads(row["data"]);entry=next((e for e in puzzle["entries"] if e["id"]==req.entryId),None)
    if not entry: raise HTTPException(404,"Clue not found")
    prefix={"easier":"Simply put: ","harder":"More obliquely: ","regenerate":"Another way to find it: "}.get(req.action,"")
    return {"clue":prefix+entry["clue"]}

@app.post("/api/puzzles/{puzzle_id}/rebuild")
def rebuild_puzzle(puzzle_id: str, payload: dict,user=Depends(current_user)):
    with db() as conn: row=conn.execute("SELECT data,owner_id FROM puzzles WHERE id=?",(puzzle_id,)).fetchone()
    if not row or row["owner_id"]!=user["id"]: raise HTTPException(403,"This puzzle belongs to another account.")
    puzzle=json.loads(row["data"])
    items=[Candidate(str(item.get("answer","")),str(item.get("clue","")),bool(item.get("locked"))) for item in payload.get("entries",[])[:60]]
    proposed={normalize(item.answer) for item in items}
    for entry in puzzle.get("entries",[]):
        if entry.get("locked") and normalize(entry.get("answer","")) not in proposed:
            items.append(Candidate(entry["answer"],entry["clue"],True))
    try: structure=build(items,puzzle.get("size","M"),secrets.randbits(32))
    except ValueError as error: raise HTTPException(422,str(error))
    puzzle.update(structure);puzzle["updatedAt"]=time.strftime("%Y-%m-%dT%H:%M:%SZ",time.gmtime())
    with db() as conn: conn.execute("UPDATE puzzles SET data=?,updated=? WHERE id=?",(json.dumps(puzzle),time.time(),puzzle_id))
    return puzzle

def session_copy(row: sqlite3.Row,puzzle_data: str | None = None) -> dict:
    result={"id":row["id"],"puzzleId":row["puzzle_id"],"label":row["label"],"createdAt":time.strftime("%Y-%m-%dT%H:%M:%SZ",time.gmtime(row["created"])),"updatedAt":time.strftime("%Y-%m-%dT%H:%M:%SZ",time.gmtime(row["updated"]))}
    source=puzzle_data or (row["data"] if "data" in row.keys() else None)
    if source:
        puzzle=json.loads(source);state=json.loads(row["state"] or "{}")
        keys={f"{cell['row']},{cell['col']}" for grid_row in puzzle.get("grid",[]) for cell in grid_row if cell}
        result.update({"filledSquares":sum(bool(state.get(key)) for key in keys),"totalSquares":len(keys)})
    return result

@app.post("/api/puzzles/{puzzle_id}/sessions")
def create_session(puzzle_id: str,payload: SessionRequest,user=Depends(current_user)):
    with db() as conn:
        puzzle=conn.execute("SELECT owner_id,data FROM puzzles WHERE id=?",(puzzle_id,)).fetchone()
        count=conn.execute("SELECT COUNT(*) FROM live_sessions WHERE puzzle_id=?",(puzzle_id,)).fetchone()[0]
    if not puzzle or puzzle["owner_id"]!=user["id"]: raise HTTPException(403,"This puzzle belongs to another account.")
    label=re.sub(r"\s+"," ",payload.label).strip()[:60] or f"Live link {count+1}"
    session_id=secrets.token_urlsafe(18);now=time.time()
    with db() as conn:
        conn.execute("INSERT INTO live_sessions(id,puzzle_id,owner_id,label,state,created,updated,active) VALUES(?,?,?,?,?,?,?,1)",(session_id,puzzle_id,user["id"],label,"{}",now,now))
        row=conn.execute("SELECT * FROM live_sessions WHERE id=?",(session_id,)).fetchone()
    return session_copy(row,puzzle["data"])

@app.get("/api/puzzles/{puzzle_id}/sessions")
def list_sessions(puzzle_id: str,user=Depends(current_user)):
    with db() as conn:
        puzzle=conn.execute("SELECT owner_id FROM puzzles WHERE id=?",(puzzle_id,)).fetchone()
        if not puzzle or puzzle["owner_id"]!=user["id"]: raise HTTPException(403,"This puzzle belongs to another account.")
        rows=conn.execute("SELECT s.*,p.data FROM live_sessions s JOIN puzzles p ON p.id=s.puzzle_id WHERE s.puzzle_id=? AND s.active=1 ORDER BY s.created DESC",(puzzle_id,)).fetchall()
    return [session_copy(row) for row in rows]

@app.put("/api/puzzles/{puzzle_id}/sessions/{session_id}")
def rename_session(puzzle_id: str,session_id: str,payload: SessionRequest,user=Depends(current_user)):
    label=re.sub(r"\s+"," ",payload.label).strip()[:60]
    if not label: raise HTTPException(422,"Give this live link a name.")
    with db() as conn:
        row=conn.execute("SELECT owner_id FROM live_sessions WHERE id=? AND puzzle_id=? AND active=1",(session_id,puzzle_id)).fetchone()
        if not row or row["owner_id"]!=user["id"]: raise HTTPException(403,"This live link belongs to another account.")
        conn.execute("UPDATE live_sessions SET label=?,updated=? WHERE id=?",(label,time.time(),session_id))
        updated=conn.execute("SELECT s.*,p.data FROM live_sessions s JOIN puzzles p ON p.id=s.puzzle_id WHERE s.id=?",(session_id,)).fetchone()
    return session_copy(updated)

@app.delete("/api/puzzles/{puzzle_id}/sessions/{session_id}")
def revoke_session(puzzle_id: str,session_id: str,user=Depends(current_user)):
    with db() as conn:
        row=conn.execute("SELECT owner_id FROM live_sessions WHERE id=? AND puzzle_id=?",(session_id,puzzle_id)).fetchone()
        if not row or row["owner_id"]!=user["id"]: raise HTTPException(403,"This live link belongs to another account.")
        conn.execute("UPDATE live_sessions SET active=0,updated=? WHERE id=?",(time.time(),session_id))
    rooms.pop(session_id,None)
    return {"ok":True}

@app.get("/api/sessions/{session_id}")
def get_session(session_id: str):
    with db() as conn: row=conn.execute("SELECT s.*,p.data FROM live_sessions s JOIN puzzles p ON p.id=s.puzzle_id WHERE s.id=? AND s.active=1",(session_id,)).fetchone()
    if not row: raise HTTPException(404,"This live link is unavailable.")
    return {"session":session_copy(row),"puzzle":public_copy(json.loads(row["data"]))}

PRESENCE_COLORS=("#d45555","#2f80c9","#8b5cc7","#dc7a22","#138f73","#c13b8a","#647b22","#187b9b")
rooms=defaultdict(lambda:{"values":None,"clients":{}})

def presence(room):
    return {
        "type":"presence",
        "count":len(room["clients"]),
        "participants":[{"id":client_id,"color":client["color"],"key":client["key"],"entryId":client["entryId"]} for client_id,client in room["clients"].items()]
    }

@app.websocket("/ws/sessions/{session_id}")
async def collaborate(websocket: WebSocket,session_id: str):
    with db() as conn: row=conn.execute("SELECT state FROM live_sessions WHERE id=? AND active=1",(session_id,)).fetchone()
    if not row:
        await websocket.close(code=4404);return
    room=rooms[session_id]
    if room["values"] is None: room["values"]=json.loads(row["state"] or "{}")
    await websocket.accept();client_id=secrets.token_hex(4)
    used={client["color"] for client in room["clients"].values()};available=[color for color in PRESENCE_COLORS if color not in used]
    room["clients"][client_id]={"socket":websocket,"color":secrets.choice(available or PRESENCE_COLORS),"key":None,"entryId":None}
    await websocket.send_json({**presence(room),"type":"state","values":room["values"],"selfId":client_id});await broadcast(room,presence(room))
    try:
        while True:
            message=await websocket.receive_json()
            if message.get("type")=="cell" and re.fullmatch(r"\d+,\d+",str(message.get("key",""))):
                value=str(message.get("value","")).upper()[:1];room["values"][message["key"]]=value
                with db() as conn: conn.execute("UPDATE live_sessions SET state=?,updated=? WHERE id=?",(json.dumps(room["values"]),time.time(),session_id))
                await broadcast(room,{"type":"cell","key":message["key"],"value":value},client_id)
            elif message.get("type")=="focus" and re.fullmatch(r"\d+,\d+",str(message.get("key",""))):
                entry_id=str(message.get("entryId","")).upper()
                room["clients"][client_id]["key"]=message["key"]
                room["clients"][client_id]["entryId"]=entry_id if re.fullmatch(r"\d+[AD]",entry_id) else None
                await broadcast(room,presence(room),client_id)
    except WebSocketDisconnect:
        room["clients"].pop(client_id,None)
        await broadcast(room,presence(room))

async def broadcast(room,message,exclude=None):
    stale=[]
    for cid,client in room["clients"].items():
        if cid==exclude: continue
        try: await client["socket"].send_json(message)
        except Exception: stale.append(cid)
    for cid in stale: room["clients"].pop(cid,None)
