from __future__ import annotations

import hashlib, json, os, re, secrets, sqlite3, time, urllib.request, uuid
from collections import Counter, defaultdict
from pathlib import Path

from fastapi import FastAPI, Header, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from .crossword import Candidate, build, normalize

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
DB = DATA / "pencil-grid.sqlite3"
DATA.mkdir(exist_ok=True)
app = FastAPI(title="Pencil & Grid API", version="1.0.0")
app.add_middleware(CORSMiddleware, allow_origins=["https://jens246.github.io", "http://localhost:3000", "http://localhost:3001", "http://localhost:3002"], allow_origin_regex=r"https?://(localhost|127\.0\.0\.1)(:\d+)?", allow_methods=["*"], allow_headers=["*"])

PACKS = {
  "history": [("ANTHONY","Suffrage leader Susan B. ___"),("TUBMAN","Underground Railroad conductor Harriet"),("PARKS","Rosa, whose refusal helped spark a boycott"),("TRUTH","Sojourner who asked 'Ain't I a Woman?'"),("EARHART","Aviation pioneer Amelia"),("CHISHOLM","First Black woman elected to Congress"),("MANKILLER","First woman to lead the Cherokee Nation"),("WHEATLEY","Revolutionary-era poet Phillis"),("CARSON","Environmental writer Rachel"),("CLINTON","Early U.S. senator DeWitt's surname—and a later secretary of state"),("RIDE","First American woman in space"),("BETHUNE","Educator Mary McLeod ___"),("ADAMS","First Lady and advocate Abigail"),("BARTON","Red Cross founder Clara"),("HEIGHT","Civil rights leader Dorothy")],
  "cell biology": [("NUCLEUS","Cell's DNA-holding control center"),("MEMBRANE","Selective boundary around a cell"),("RIBOSOME","Protein-making structure"),("MITOSIS","Cell division producing two matching nuclei"),("CYTOPLASM","Gel-like material inside a cell"),("ORGANELLE","Specialized structure within a cell"),("VACUOLE","Storage sac in a cell"),("ENZYME","Protein that speeds a reaction"),("CHROMOSOME","Packaged structure of DNA"),("OSMOSIS","Movement of water across a membrane"),("PROTEIN","Product assembled by ribosomes"),("GOLGI","Organelle that sorts and packages proteins"),("LIPID","Molecule forming much of a cell membrane"),("MATRIX","Inner compartment of a mitochondrion")],
  "shakespeare": [("HAMLET","Prince haunted by his father's ghost"),("TEMPEST","Island play with Prospero"),("MACBETH","Thane urged on by three witches"),("OTHELLO","General deceived by Iago"),("VIOLA","Twelfth Night heroine in disguise"),("FALSTAFF","Boastful knight and tavern companion"),("SONNET","Fourteen-line poetic form"),("VERONA","City of Romeo and Juliet"),("OBERON","Fairy king in A Midsummer Night's Dream"),("PROSPERO","Exiled duke with a magic book"),("GLOBE","London theater associated with the Bard"),("BARD","Traditional nickname for Shakespeare"),("LEAR","Aging king with three daughters"),("ROSALIND","Heroine who flees to Arden")],
  "constitutional": [("PRECEDENT","Earlier ruling that guides a court"),("JUDICIARY","Branch that interprets the law"),("FEDERALISM","Division of power between national and state governments"),("AMENDMENT","Formal change to the Constitution"),("RATIFY","Approve formally"),("LIBERTY","Freedom protected by due process"),("COMMERCE","Interstate activity Congress may regulate"),("VETO","Presidential rejection of a bill"),("QUORUM","Minimum membership needed to conduct business"),("SENATE","Upper chamber of Congress"),("PARDON","Executive forgiveness for an offense"),("CLAUSE","Distinct provision in a legal document"),("ARTICLE","One of seven major divisions of the Constitution"),("STANDING","Legal ability to bring a case")],
  "philadelphia": [("LIBERTYBELL","Cracked symbol housed near Independence Hall"),("READING","Market on Arch Street"),("LOVE","Robert Indiana sculpture by City Hall"),("SCHUYLKILL","River along Boathouse Row"),("MUMMERS","Colorful New Year's Day parade tradition"),("ROCKY","Movie boxer associated with museum steps"),("ELFRETH","First name of America's oldest residential street"),("FRANKLIN","Founding father strongly tied to the city"),("FAIRMOUNT","Large city park and neighborhood"),("CHEESESTEAK","Famous local sandwich"),("RITTENHOUSE","Center City square and neighborhood"),("INDEPENDENCE","Hall where the Declaration was adopted"),("PHILLIES","Citizens Bank Park team")],
  "pirate": [("BONNY","Pirate Anne ___"),("READ","Pirate Mary ___"),("SLOOP","Small sailing vessel favored by pirates"),("CUTLASS","Curved sailor's sword"),("GALLEON","Large multi-deck sailing ship"),("CORSAIR","Another word for a privateer"),("MUTINY","Rebellion against a ship's authority"),("PLUNDER","Stolen treasure or goods"),("PARLEY","Conference between opposing sides"),("COMPASS","Tool pointing a sailor north"),("RANSOM","Payment demanded for a captive"),("TAVERN","Portside place for news and drink"),("CALICO","Nickname fabric of pirate Jack Rackham")],
}
STOP = set("about above after again against also among because being between could every first from have into just more most other over should some such than that their them then there these they this through under very were what when where which while with would your".split())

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

class ClueRequest(BaseModel):
    entryId: str
    action: str

def db():
    connection = sqlite3.connect(DB)
    connection.row_factory = sqlite3.Row
    return connection

@app.on_event("startup")
def startup():
    with db() as conn:
        conn.execute("CREATE TABLE IF NOT EXISTS puzzles (id TEXT PRIMARY KEY, data TEXT NOT NULL, edit_hash TEXT NOT NULL, visibility TEXT NOT NULL, updated REAL NOT NULL, plays INTEGER NOT NULL DEFAULT 0)")

def token_hash(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()

def title_for(topic: str) -> str:
    clean = re.sub(r"\s+", " ", topic).strip()
    return clean.title() if len(clean) < 42 else clean[:39].rstrip() + "…"

def pack_for(topic: str):
    lowered = topic.lower()
    for key, pack in PACKS.items():
        if key in lowered or (key == "history" and any(word in lowered for word in ("women", "american history"))):
            return [Candidate(a,c) for a,c in pack]
    return []

def from_words(text: str, topic: str):
    items=[]
    for line in re.split(r"[\n,;]+", text):
        required="*" in line
        answer=line.replace("*","").strip()
        if not answer: continue
        answer, _, custom_clue = answer.partition("|")
        clean=normalize(answer)
        if clean: items.append(Candidate(clean, custom_clue.strip() or f"A key term connected with {topic}", required))
    return items

def from_material(text: str, topic: str):
    counts=Counter(word.upper() for word in re.findall(r"[A-Za-z]{4,18}",text) if word.lower() not in STOP)
    return [Candidate(word, f"A notable term from the supplied material about {topic}") for word,_ in counts.most_common(24)]

def gemini_candidates(req: GenerateRequest):
    key=os.getenv("GEMINI_API_KEY")
    if not key: return []
    model=os.getenv("GEMINI_MODEL","gemini-2.5-flash-lite")
    prompt=f"Return only a JSON array of 24 objects with answer and clue for a {req.difficulty.lower()} {req.audience} crossword about {req.topic}. Answers must be 3-18 letters after removing spaces, thematic, varied, and clues must be accurate, non-duplicate, {req.clueStyle.lower()} style. Source material if provided: {req.material[:8000]}"
    request=urllib.request.Request(f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={key}",data=json.dumps({"contents":[{"parts":[{"text":prompt}]}],"generationConfig":{"responseMimeType":"application/json"}}).encode(),headers={"Content-Type":"application/json"})
    try:
        with urllib.request.urlopen(request,timeout=25) as response: data=json.load(response)
        parsed=json.loads(data["candidates"][0]["content"]["parts"][0]["text"])
        return [Candidate(item["answer"],item["clue"]) for item in parsed if item.get("answer") and item.get("clue")]
    except Exception: return []

def candidates(req: GenerateRequest):
    if req.method == "words": return from_words(req.words,req.topic)
    if req.method == "material":
        found=gemini_candidates(req) or from_material(req.material,req.topic)
        return found
    found=gemini_candidates(req) or pack_for(req.topic)
    if found: return found
    topic_words=[w for w in re.findall(r"[A-Za-z]{3,18}",req.topic)]
    generic=[("THEME","The subject tying this puzzle together"),("STUDY","Give focused attention to a subject"),("IDEA","A thought worth exploring"),("NOTES","Study material written down"),("LESSON","A unit of learning"),("DETAIL","A small but meaningful fact"),("REVIEW","Look over material again"),("CONTEXT","Surrounding information that adds meaning"),("ANSWER","What each clue is looking for"),("LETTER","A single crossword square entry"),("TOPIC","Subject of discussion"),("LEARN","Gain knowledge")]
    return [Candidate(w,f"A word from the requested topic: {w}") for w in topic_words]+[Candidate(a,c) for a,c in generic]

def public_copy(data: dict):
    copy=json.loads(json.dumps(data));copy.pop("editToken",None);return copy

@app.get("/api/health")
def health(): return {"ok": True, "service":"pencil-grid"}

@app.post("/api/generate")
def generate(req: GenerateRequest):
    try: structure=build(candidates(req),req.size,req.remixSeed or secrets.randbits(32))
    except ValueError as error: raise HTTPException(422,str(error))
    now=time.strftime("%Y-%m-%dT%H:%M:%SZ",time.gmtime());puzzle_id=str(uuid.uuid4());token=secrets.token_urlsafe(24)
    article="an" if req.difficulty.lower()[:1] in "aeiou" else "a"
    puzzle={"id":puzzle_id,"editToken":token,"title":title_for(req.topic),"description":f"{article.title()} {req.difficulty.lower()} crossword about {req.topic}.","topic":req.topic,"size":req.size,"difficulty":req.difficulty,"clueStyle":req.clueStyle,"method":req.method,**structure,"visibility":"private","playMode":"individual","options":{"letterCheck":True,"wordCheck":True,"puzzleCheck":True,"hints":True,"revealLetter":True,"revealWord":True,"immediateErrors":False,"timer":True},"joinCode":puzzle_id[:6].upper(),"createdAt":now,"updatedAt":now,"playCount":0}
    with db() as conn: conn.execute("INSERT INTO puzzles VALUES (?,?,?,?,?,0)",(puzzle_id,json.dumps(puzzle),token_hash(token),"private",time.time()))
    return puzzle

@app.get("/api/puzzles/{puzzle_id}")
def get_puzzle(puzzle_id: str):
    with db() as conn: row=conn.execute("SELECT * FROM puzzles WHERE id=?",(puzzle_id,)).fetchone()
    if not row: raise HTTPException(404,"Puzzle not found")
    if row["visibility"] == "private": raise HTTPException(404,"This puzzle is private")
    data=json.loads(row["data"]);data["playCount"]=row["plays"]
    with db() as conn: conn.execute("UPDATE puzzles SET plays=plays+1 WHERE id=?",(puzzle_id,))
    return public_copy(data)

@app.put("/api/puzzles/{puzzle_id}")
def save_puzzle(puzzle_id: str, payload: dict, x_edit_token: str = Header(default="")):
    with db() as conn: row=conn.execute("SELECT edit_hash FROM puzzles WHERE id=?",(puzzle_id,)).fetchone()
    if not row or not secrets.compare_digest(row["edit_hash"],token_hash(x_edit_token)): raise HTTPException(403,"This draft belongs to another pencil box")
    payload["id"]=puzzle_id;payload["editToken"]=x_edit_token;payload["updatedAt"]=time.strftime("%Y-%m-%dT%H:%M:%SZ",time.gmtime());visibility=payload.get("visibility","private")
    with db() as conn: conn.execute("UPDATE puzzles SET data=?,visibility=?,updated=? WHERE id=?",(json.dumps(payload),visibility,time.time(),puzzle_id))
    return payload

@app.get("/api/public/puzzles")
def list_public():
    with db() as conn: rows=conn.execute("SELECT data,plays FROM puzzles WHERE visibility='public' ORDER BY updated DESC LIMIT 100").fetchall()
    result=[]
    for row in rows:
        data=public_copy(json.loads(row["data"]));data["playCount"]=row["plays"];result.append(data)
    return result

@app.post("/api/puzzles/{puzzle_id}/clue")
def revise_clue(puzzle_id: str, req: ClueRequest, x_edit_token: str = Header(default="")):
    with db() as conn: row=conn.execute("SELECT data,edit_hash FROM puzzles WHERE id=?",(puzzle_id,)).fetchone()
    if not row or not secrets.compare_digest(row["edit_hash"],token_hash(x_edit_token)): raise HTTPException(403,"Editor token required")
    puzzle=json.loads(row["data"]);entry=next((e for e in puzzle["entries"] if e["id"]==req.entryId),None)
    if not entry: raise HTTPException(404,"Clue not found")
    prefix={"easier":"Simply put: ","harder":"More obliquely: ","regenerate":"Another way to find it: "}.get(req.action,"")
    return {"clue":prefix+entry["clue"]}

rooms=defaultdict(lambda:{"values":{},"clients":{},"players":[]})
@app.websocket("/ws/sessions/{puzzle_id}")
async def collaborate(websocket: WebSocket,puzzle_id: str,nickname: str=Query("Guest puzzler")):
    await websocket.accept();room=rooms[puzzle_id];client_id=secrets.token_hex(4);room["clients"][client_id]=websocket;room["players"].append(nickname[:32]);await websocket.send_json({"type":"state","values":room["values"],"players":room["players"]});await broadcast(room,{"type":"presence","players":room["players"]})
    try:
        while True:
            message=await websocket.receive_json()
            if message.get("type")=="cell" and re.fullmatch(r"\d+,\d+",str(message.get("key",""))):
                value=str(message.get("value","")).upper()[:1];room["values"][message["key"]]=value;await broadcast(room,{"type":"cell","key":message["key"],"value":value},client_id)
    except WebSocketDisconnect:
        room["clients"].pop(client_id,None)
        try: room["players"].remove(nickname[:32])
        except ValueError: pass
        await broadcast(room,{"type":"presence","players":room["players"]})

async def broadcast(room,message,exclude=None):
    stale=[]
    for cid,socket in room["clients"].items():
        if cid==exclude: continue
        try: await socket.send_json(message)
        except Exception: stale.append(cid)
    for cid in stale: room["clients"].pop(cid,None)
