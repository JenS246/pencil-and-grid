'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import { editCrossword, generateCandidates } from '../lib/gemini';
import type { Cell, CreateSettings, Direction, Entry, LiveSession, PlayerOptions, Puzzle, User } from '../lib/types';

const DEFAULT_SETTINGS: CreateSettings = {topic: '', size: 'M', difficulty: 'Easy', audience: 'Adult / general', method: 'topic', words: '', material: '', clueStyle: 'Mixed'};
const GEMINI_KEY = 'pencil-grid-gemini-key';
type View = 'home' | 'editor' | 'play' | 'live' | 'box' | 'shelf';
type LivePresence = {id: string; color: string; key: string | null; entryId: string | null};

function route(): {view: View; id?: string} {
  if (typeof window === 'undefined') return {view: 'home'};
  const parts = window.location.hash.replace(/^#\/?/, '').split('/');
  if (parts[0] === 'play' && parts[1]) return {view: 'play', id: parts[1]};
  if (parts[0] === 'live' && parts[1]) return {view: 'live', id: parts[1]};
  if (parts[0] === 'edit' && parts[1]) return {view: 'editor', id: parts[1]};
  if (parts[0] === 'box') return {view: 'box'};
  if (parts[0] === 'shelf') return {view: 'shelf'};
  return {view: 'home'};
}
function Logo() { return <a className="brand" href="#/"><span className="brand-mark">#</span><span>Pencil &amp; Grid</span></a>; }
function Header({user, onSettings, onLogout, compact = false}: {user: User | null; onSettings?: () => void; onLogout?: () => void; compact?: boolean}) {
  return <header className={`masthead ${compact ? 'compact' : ''}`}><Logo/><nav aria-label="Main navigation"><a href="#/shelf">Puzzle Shelf</a>{user && <a href="#/box">My Puzzle Box</a>}</nav><div className="account-actions">{user ? <><span className="account-chip">{user.username}</span><button className="settings-button" onClick={onSettings}>⚙ Settings</button><button className="text-button" onClick={onLogout}>Log out</button><a className="new-puzzle" href="#/">+ New puzzle</a></> : <a className="new-puzzle" href="#/">Sign up / log in</a>}</div></header>;
}
function Status({children, error = false}: {children: React.ReactNode; error?: boolean}) { return <p className={`status-note ${error ? 'error' : ''}`} role={error ? 'alert' : 'status'}>{children}</p>; }

function Auth({onAuth}: {onAuth: (user: User) => void}) {
  const [mode, setMode] = useState<'login' | 'register'>('register');
  const [username, setUsername] = useState(''); const [password, setPassword] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(event: React.FormEvent) { event.preventDefault(); setBusy(true); setError(''); try { onAuth(await api[mode](username.trim(), password)); } catch (e) { setError(e instanceof Error ? e.message : 'Could not open your puzzle box.'); } finally { setBusy(false); } }
  return <><Header user={null}/><main className="auth-page"><section className="auth-intro"><p className="scribble">Your own puzzle workshop</p><h1>Make crosswords worth passing around.</h1><p>Create an account to build and edit. Anyone you share a collaborative puzzle with can join and solve—no account required.</p><a href="#/shelf">Browse the public Puzzle Shelf →</a></section><form className="auth-card" onSubmit={submit}><div className="auth-tabs"><button type="button" className={mode === 'register' ? 'active' : ''} onClick={() => setMode('register')}>Sign up</button><button type="button" className={mode === 'login' ? 'active' : ''} onClick={() => setMode('login')}>Log in</button></div><h2>{mode === 'register' ? 'Start your puzzle box' : 'Welcome back'}</h2><label>Username<input autoComplete="username" minLength={3} maxLength={40} required value={username} onChange={e => setUsername(e.target.value)} placeholder="puzzle-person"/></label><label>Password<input type="password" autoComplete={mode === 'register' ? 'new-password' : 'current-password'} minLength={12} required value={password} onChange={e => setPassword(e.target.value)}/></label>{mode === 'register' && <small>Use 12+ characters. Your password is protected with Argon2.</small>}<button className="make-button" disabled={busy}>{busy ? 'Sharpening pencils…' : mode === 'register' ? 'Create account' : 'Log in'}</button>{error && <Status error>{error}</Status>}</form></main></>;
}

function Settings({user, onClose}: {user: User; onClose: () => void}) {
  const [tab, setTab] = useState<'account' | 'ai'>('account');
  const [currentPassword, setCurrent] = useState(''); const [newPassword, setNew] = useState(''); const [confirmPassword, setConfirm] = useState('');
  const [key, setKey] = useState(() => localStorage.getItem(GEMINI_KEY) || ''); const [message, setMessage] = useState(''); const [error, setError] = useState('');
  async function changePassword(e: React.FormEvent) { e.preventDefault(); setError(''); if (newPassword !== confirmPassword) return setError('New passwords do not match.'); try { await api.changePassword(currentPassword, newPassword); setCurrent(''); setNew(''); setConfirm(''); setMessage('Password changed.'); } catch (err) { setError(err instanceof Error ? err.message : 'Could not change password.'); } }
  function saveKey(e: React.FormEvent) { e.preventDefault(); if (key.trim()) localStorage.setItem(GEMINI_KEY, key.trim()); else localStorage.removeItem(GEMINI_KEY); setMessage(key.trim() ? 'Gemini key saved in this browser.' : 'Gemini key removed.'); }
  return <div className="modal-backdrop" onMouseDown={onClose}><section className="settings-card" role="dialog" aria-modal="true" aria-label="Settings" onMouseDown={e => e.stopPropagation()}><header><div><p className="eyebrow">SETTINGS</p><h2>{user.username}</h2></div><button className="modal-close" onClick={onClose} aria-label="Close settings">×</button></header><div className="settings-tabs"><button className={tab === 'account' ? 'active' : ''} onClick={() => {setTab('account'); setMessage(''); setError('');}}>Account &amp; security</button><button className={tab === 'ai' ? 'active' : ''} onClick={() => {setTab('ai'); setMessage(''); setError('');}}>AI builder</button></div>{tab === 'account' ? <form onSubmit={changePassword}><label>Current password<input type="password" autoComplete="current-password" required value={currentPassword} onChange={e => setCurrent(e.target.value)}/></label><label>New password<input type="password" autoComplete="new-password" minLength={12} required value={newPassword} onChange={e => setNew(e.target.value)}/></label><label>Confirm new password<input type="password" autoComplete="new-password" minLength={12} required value={confirmPassword} onChange={e => setConfirm(e.target.value)}/></label><button className="make-button">Change password</button></form> : <form onSubmit={saveKey}><label>Gemini API key<input type="password" autoComplete="off" value={key} onChange={e => setKey(e.target.value)} placeholder="AIza…"/></label><p className="settings-help">Gemini Flash drafts the puzzle; Flash-Lite powers the chat editor. Like the Jeopardy app, your key stays in this browser and is sent directly to Google—not to the Pencil &amp; Grid backend.</p><button className="make-button">Save locally</button></form>}{message && <Status>{message}</Status>}{error && <Status error>{error}</Status>}</section></div>;
}

function Maker({user, onCreated, onSettings, shell}: {user: User; onCreated: (p: Puzzle) => void; onSettings: () => void; shell: React.ReactNode}) {
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const hasKey = typeof window !== 'undefined' && Boolean(localStorage.getItem(GEMINI_KEY));
  const set = <K extends keyof CreateSettings>(key: K, value: CreateSettings[K]) => setSettings(s => ({...s, [key]: value}));

  async function make(event: React.FormEvent) {
    event.preventDefault();
    setError('');
    if (!settings.topic.trim()) return setError('Tell Gemini what your puzzle should be about.');
    const key = localStorage.getItem(GEMINI_KEY);
    if (!key) {
      onSettings();
      return setError('Add your Gemini API key under Settings → AI builder before generating.');
    }
    setBusy(true);
    try {
      const candidates = await generateCandidates(key, settings);
      onCreated(await api.generate(settings, undefined, candidates));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The words would not sit still. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return <>{shell}<main className="home-page">
    <section className="hero-copy"><p className="scribble">AI crossword workshop for {user.username}</p><h1>What should Gemini make a crossword about?</h1><p>Every new puzzle is generated with Gemini Flash using your own API key. There are no templates or default puzzles.</p></section>
    <section className="workbench"><form className="maker-card" onSubmit={make}>
      <div className={`creation-path ai-path ${hasKey ? 'key-ready' : ''}`}>
        <strong>{hasKey ? 'Gemini is connected' : 'Gemini API key required'}</strong>
        <span>{hasKey ? 'Your key is saved locally in this browser. You’re ready to generate.' : 'Add your key once in Settings. It stays in this browser and is never sent to the Pencil & Grid backend.'}</span>
        <button type="button" onClick={onSettings}>{hasKey ? 'Manage key in Settings' : 'Add Gemini API key in Settings →'}</button>
      </div>
      <fieldset><legend>Generate from</legend><div className="method-list ai-methods">
        <label className={settings.method === 'topic' ? 'selected' : ''}><input type="radio" name="method" checked={settings.method === 'topic'} onChange={() => set('method','topic')}/><span><em className="key-required">Gemini Flash</em><strong>A topic</strong><small>Describe the subject and Gemini will choose the answers and clues.</small></span></label>
        <label className={settings.method === 'material' ? 'selected' : ''}><input type="radio" name="method" checked={settings.method === 'material'} onChange={() => set('method','material')}/><span><em className="key-required">Gemini Flash</em><strong>Source material</strong><small>Paste notes or a reading and Gemini will build from it.</small></span></label>
      </div></fieldset>
      <label className="topic-field" htmlFor="topic">Puzzle topic<textarea id="topic" rows={2} value={settings.topic} onChange={e => set('topic', e.target.value)} placeholder="Philadelphia architecture, women in computing, marine biology…"/></label>
      {settings.method === 'material' && <label className="sub-field">Source material<textarea rows={7} value={settings.material} onChange={e => set('material',e.target.value)} placeholder="Paste class notes, a reading passage, or vocabulary here…"/></label>}
      <fieldset><legend>Puzzle size</legend><div className="choice-row">{(['XS','S','M','L'] as const).map(item => <button type="button" key={item} className={settings.size === item ? 'active' : ''} onClick={() => set('size', item)}>{item}</button>)}</div></fieldset>
      <fieldset><legend>Difficulty</legend><div className="choice-row wide">{(['Easy','Medium','Hard'] as const).map(item => <button type="button" key={item} className={settings.difficulty === item ? 'active' : ''} onClick={() => set('difficulty', item)}>{item}</button>)}</div></fieldset>
      <details className="ingredients"><summary>Puzzle ingredients</summary><div className="advanced-grid"><label>Audience<select value={settings.audience} onChange={e => set('audience',e.target.value)}>{['Elementary','Middle school','High school','College','Adult / general'].map(x => <option key={x}>{x}</option>)}</select></label><label>Clue style<select value={settings.clueStyle} onChange={e => set('clueStyle',e.target.value)}>{['Straightforward','Academic','Playful','Trivia','Mixed'].map(x => <option key={x}>{x}</option>)}</select></label></div></details>
      <button className="make-button" disabled={busy || !hasKey}>{busy ? 'Gemini is writing and fitting clues…' : <>Generate My Crossword <span aria-hidden="true">→</span></>}</button>
      {!hasKey && <p className="key-blocker">Add your Gemini API key in Settings to unlock generation.</p>}
      {error && <Status error>{error}</Status>}
    </form><aside className="preview-note"><span className="tape"/><p className="note-label">AI FROM START TO FINISH</p><ol><li><b>1</b><span>Add your Gemini API key</span></li><li><b>2</b><span>Describe the puzzle you want</span></li><li><b>3</b><span>Edit it with the Flash-Lite chat</span></li></ol><p className="pencil-note">No templates. No default word lists. Every puzzle starts fresh from your prompt.</p></aside></section>
  </main></>;
}

function Grid({puzzle, values = {}, active, activeEntry, onCell, onKey, reveal = false, remotePresence = []}: {puzzle: Puzzle; values?: Record<string,string>; active?: string; activeEntry?: Entry; onCell?: (c: Cell) => void; onKey?: (e: React.KeyboardEvent, c: Cell) => void; reveal?: boolean; remotePresence?: LivePresence[]}) {
  return <div className="crossword-grid" style={{gridTemplateColumns:`repeat(${puzzle.cols},1fr)`}} role="grid" aria-label={`${puzzle.title} crossword`}>{puzzle.grid.flatMap((row,r) => row.map((cell,c) => {
    if (!cell) return <span key={`${r}-${c}`} className="grid-block"/>;
    const key=`${r},${c}`;
    const remoteHere=remotePresence.filter(person=>person.key===key);
    const remoteWord=remotePresence.filter(person=>person.entryId&&cell.entryIds.includes(person.entryId));
    const presence=remoteHere.length?remoteHere:remoteWord;
    const alpha=remoteHere.length?'70':'26';
    const presenceStyle=presence.length===1?{backgroundColor:`${presence[0].color}${alpha}`} : presence.length>1?{backgroundImage:`linear-gradient(135deg,${presence.map((person,index)=>`${person.color}${alpha} ${index/presence.length*100}% ${(index+1)/presence.length*100}%`).join(',')})`}:undefined;
    return <button key={`${r}-${c}`} data-cell-key={key} className={`grid-cell ${active === key ? 'active' : ''} ${activeEntry && cell.entryIds.includes(activeEntry.id) ? 'in-word' : ''} ${remoteHere.length?'remote-active':remoteWord.length?'remote-word':''}`} style={presenceStyle} onClick={() => onCell?.(cell)} onKeyDown={e => onKey?.(e,cell)}><span className="cell-number">{cell.number || ''}</span><span className="cell-letter">{reveal ? cell.letter : values[key] || ''}</span>{remoteHere.length>0&&<span className="remote-presence-marks" aria-hidden="true">{remoteHere.map(person=><i key={person.id} style={{backgroundColor:person.color}}/>)}</span>}</button>;
  }))}</div>;
}
function EntryList({title, entries, activeId, onPick, onHover, editing, onChange, onAction}: {title:string; entries:Entry[]; activeId?:string; onPick?:(e:Entry)=>void; onHover?:(e:Entry|null)=>void; editing?:boolean; onChange?:(id:string,value:string)=>void; onAction?:(e:Entry,action:string)=>void}) {
  return <section className="clue-column"><h3>{title}</h3><ol>{entries.map(entry => <li key={entry.id} className={activeId === entry.id ? 'active' : ''} onMouseEnter={() => onHover?.(entry)} onMouseLeave={() => onHover?.(null)}>
    {editing ? <div className="clue-pick clue-edit" onClick={() => onPick?.(entry)}><b>{entry.id.replace(/[^0-9]/g,'')}</b><textarea rows={2} value={entry.clue} aria-label={`Clue ${entry.id}`} onFocus={() => onPick?.(entry)} onChange={e => onChange?.(entry.id,e.target.value)}/></div> : <button className="clue-pick" onClick={() => onPick?.(entry)}><b>{entry.id.replace(/[^0-9]/g,'')}</b><span>{entry.clue}</span></button>}
    {editing && <div className="entry-actions"><button className={entry.locked ? 'locked' : ''} onClick={() => onAction?.(entry,'lock')}>{entry.locked ? 'Locked' : 'Lock'}</button><button onClick={() => onAction?.(entry,'easier')}>Easier</button><button onClick={() => onAction?.(entry,'harder')}>Harder</button><button onClick={() => onAction?.(entry,'regenerate')}>New clue</button></div>}
  </li>)}</ol></section>;
}

function Editor({initial, shell, onSettings}: {initial: Puzzle; shell: React.ReactNode; onSettings: () => void}) {
  const [puzzle,setPuzzle] = useState(initial);
  const [message,setMessage] = useState('Saved to your account');
  const [answers,setAnswers] = useState(true);
  const [selectedEntry,setSelectedEntry] = useState<Entry|null>(null);
  const [hoveredEntry,setHoveredEntry] = useState<Entry|null>(null);
  const [chat,setChat]=useState('');
  const [chatLog,setChatLog]=useState<Array<{who:'you'|'editor';text:string}>>([{who:'editor',text:'Tell me what to change—make the clues trickier, swap weak answers, or tighten the theme.'}]);
  const [chatBusy,setChatBusy]=useState(false);
  const [shareOpen,setShareOpen]=useState(false);
  const [sessions,setSessions]=useState<LiveSession[]>([]);
  const [shareBusy,setShareBusy]=useState(false);
  const [shareError,setShareError]=useState('');
  const [shareMessage,setShareMessage]=useState('');

  useEffect(() => { const id = setTimeout(() => api.save(puzzle).then(saved => setMessage(`Saved · ${new Date(saved.updatedAt).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})}`)).catch(e => setMessage(e instanceof Error ? e.message : 'Could not save')), 800); return () => clearTimeout(id); }, [puzzle]);
  useEffect(() => { if (shareOpen) api.listSessions(puzzle.id).then(setSessions).catch(e=>setShareError(e instanceof Error?e.message:'Could not load live links.')); }, [shareOpen,puzzle.id]);

  function updateEntry(id:string, patch:Partial<Entry>) { setPuzzle(p => ({...p, entries:p.entries.map(e => e.id === id ? {...e,...patch} : e)})); }
  async function action(entry:Entry, kind:string) { if (kind === 'lock') return updateEntry(entry.id,{locked:!entry.locked}); try { const result = await api.checkClue(puzzle,entry.id,kind); updateEntry(entry.id,{clue:result.clue}); } catch (e) { setMessage(e instanceof Error ? e.message : 'Could not revise clue'); } }
  async function sendChat(e:React.FormEvent){e.preventDefault();const instruction=chat.trim();if(!instruction||chatBusy)return;const key=localStorage.getItem(GEMINI_KEY);if(!key){onSettings();setMessage('Add your Gemini API key in Settings to use the chat editor.');return}setChat('');setChatLog(log=>[...log,{who:'you',text:instruction}]);setChatBusy(true);try{const result=await editCrossword(key,{title:puzzle.title,description:puzzle.description,topic:puzzle.topic,difficulty:puzzle.difficulty,entries:puzzle.entries.map(x=>({answer:x.answer,clue:x.clue,locked:x.locked}))},instruction);const rebuilt=await api.rebuild(puzzle,result.entries);const next={...rebuilt,title:result.title||puzzle.title,description:result.description||puzzle.description};setPuzzle(next);await api.save(next);setChatLog(log=>[...log,{who:'editor',text:result.reply}]);setMessage('Chat edit applied and saved.');}catch(err){const text=err instanceof Error?err.message:'Could not apply that edit.';setChatLog(log=>[...log,{who:'editor',text}]);}finally{setChatBusy(false)}}

  async function copySoloLink(){
    setShareError('');
    try {
      let next=puzzle;
      if(puzzle.visibility==='private'){next={...puzzle,visibility:'unlisted'};setPuzzle(next);await api.save(next)}
      await navigator.clipboard.writeText(`${location.origin}${location.pathname}#/play/${puzzle.id}`);
      setShareMessage('Solo game link copied.');
    } catch(e){setShareError(e instanceof Error?e.message:'Could not copy the solo link.')}
  }
  async function createLiveLink(){
    setShareBusy(true);setShareError('');
    try{const created=await api.createSession(puzzle.id);setSessions(list=>[created,...list]);await navigator.clipboard.writeText(`${location.origin}${location.pathname}#/live/${created.id}`);setShareMessage(`${created.label} created and copied.`)}
    catch(e){setShareError(e instanceof Error?e.message:'Could not create a live link.')}finally{setShareBusy(false)}
  }
  async function renameLive(session:LiveSession){
    try{const updated=await api.renameSession(puzzle.id,session.id,session.label);setSessions(list=>list.map(item=>item.id===updated.id?updated:item));setShareMessage(`${updated.label} saved.`)}
    catch(e){setShareError(e instanceof Error?e.message:'Could not rename that live link.')}
  }
  async function copyLive(session:LiveSession){await navigator.clipboard.writeText(`${location.origin}${location.pathname}#/live/${session.id}`);setShareMessage(`${session.label} copied.`)}
  async function deleteLive(session:LiveSession){
    if(!window.confirm(`Delete ${session.label}? Its link will stop working.`))return;
    setShareBusy(true);setShareError('');
    try{await api.revokeSession(puzzle.id,session.id);setSessions(list=>list.filter(item=>item.id!==session.id));setShareMessage(`${session.label} deleted.`)}
    catch(error){setShareError(error instanceof Error?error.message:'Could not delete that live link.')}
    finally{setShareBusy(false)}
  }

  const across=puzzle.entries.filter(e=>e.direction==='across'), down=puzzle.entries.filter(e=>e.direction==='down');
  const highlightedEntry=hoveredEntry||selectedEntry;
  const optionLabels:Record<keyof PlayerOptions,string>={letterCheck:'Letter checking',wordCheck:'Word checking',puzzleCheck:'Puzzle checking',hints:'Hints',revealLetter:'Reveal letter',revealWord:'Reveal word',immediateErrors:'Show errors immediately',timer:'Timer'};

  return <>{shell}<main className="editor-page">
    <header className="page-heading"><div><p className="eyebrow">PUZZLE WORKSHOP</p><input className="title-editor" value={puzzle.title} onChange={e=>setPuzzle(p=>({...p,title:e.target.value}))}/><input className="description-editor" value={puzzle.description} onChange={e=>setPuzzle(p=>({...p,description:e.target.value}))} placeholder="Add a short description…"/><Status>{message}</Status></div><div className="heading-actions"><button className="secondary" onClick={()=>setAnswers(!answers)}>{answers?'Hide':'Show'} answers</button><a className="primary-link" href={`#/play/${puzzle.id}`}>Play preview →</a></div></header>
    <div className="editor-layout"><section className="grid-panel"><div className="paper-label">{puzzle.rows} × {puzzle.cols} · {puzzle.difficulty}</div><Grid puzzle={puzzle} reveal={answers} activeEntry={highlightedEntry||undefined}/></section><div className="editor-clues"><EntryList title="Across" entries={across} activeId={highlightedEntry?.id} editing onPick={setSelectedEntry} onHover={setHoveredEntry} onChange={(id,clue)=>updateEntry(id,{clue})} onAction={action}/><EntryList title="Down" entries={down} activeId={highlightedEntry?.id} editing onPick={setSelectedEntry} onHover={setHoveredEntry} onChange={(id,clue)=>updateEntry(id,{clue})} onAction={action}/></div><aside className="chat-sidebar"><header><span className="ai-dot"/>Flash-Lite editor</header><div className="chat-log">{chatLog.map((item,i)=><p key={i} className={item.who}><b>{item.who==='you'?'You':'Editor'}</b>{item.text}</p>)}{chatBusy&&<p className="editor"><b>Editor</b>Rethinking the grid…</p>}</div><form onSubmit={sendChat}><textarea rows={3} value={chat} onChange={e=>setChat(e.target.value)} placeholder="Make the clues more playful…"/><button disabled={chatBusy||!chat.trim()}>Apply edit →</button></form><small>AI changes are rebuilt and saved to your account.</small></aside></div>
    <button className="sticky-share" onClick={()=>{setShareMessage('');setShareError('');setShareOpen(true)}}>Share</button>
  </main>
  {shareOpen&&<div className="modal-backdrop" onMouseDown={()=>setShareOpen(false)}><section className="share-card" role="dialog" aria-modal="true" aria-label="Share puzzle" onMouseDown={e=>e.stopPropagation()}><header><div><p className="eyebrow">SHARE PUZZLE</p><h2>Solo and live links</h2></div><button className="modal-close" onClick={()=>setShareOpen(false)} aria-label="Close share menu">×</button></header>
    <section className="share-section"><div><h3>Solo game</h3><p>One clean game link. Each visitor gets their own empty board.</p></div><label>Access<select value={puzzle.visibility} onChange={e=>setPuzzle(p=>({...p,visibility:e.target.value as Puzzle['visibility']}))}><option value="private">Private</option><option value="unlisted">Anyone with the link</option><option value="public">Anyone + Puzzle Shelf</option></select></label><button className="copy-link" onClick={copySoloLink}>{puzzle.visibility==='private'?'Enable link & copy':'Copy solo link'}</button></section>
    <section className="share-section live-links"><div><h3>Live sessions</h3><p>Each link has its own saved, real-time collaborative board.</p></div><button className="new-live-link" disabled={shareBusy} onClick={createLiveLink}>{shareBusy?'Creating…':'+ Create live link'}</button>{sessions.map(session=>{const percent=session.totalSquares?Math.round(session.filledSquares/session.totalSquares*100):0;return <div className="live-link-row" key={session.id}><div className="live-link-identity"><input aria-label={`Name for ${session.label}`} value={session.label} onChange={e=>setSessions(list=>list.map(item=>item.id===session.id?{...item,label:e.target.value}:item))} onBlur={()=>renameLive(session)}/><small>{session.filledSquares} / {session.totalSquares} squares · {percent}%</small></div><a href={`#/live/${session.id}`} target="_blank">Open</a><button onClick={()=>copyLive(session)}>Copy link</button><button className="delete-live-link" disabled={shareBusy} onClick={()=>deleteLive(session)}>Delete</button></div>})}</section>
    <details className="share-assistance"><summary>Player settings</summary><div>{(Object.keys(optionLabels) as Array<keyof PlayerOptions>).map(key=><label key={key}><input type="checkbox" checked={puzzle.options[key]} onChange={e=>setPuzzle(p=>({...p,options:{...p.options,[key]:e.target.checked}}))}/>{optionLabels[key]}</label>)}</div></details>
    {shareMessage&&<Status>{shareMessage}</Status>}{shareError&&<Status error>{shareError}</Status>}
  </section></div>}</>;
}

function Player({initial, shell, sessionId}: {initial:Puzzle; shell: React.ReactNode; sessionId?:string}) {
  const [puzzle] = useState(initial); const [values,setValues]=useState<Record<string,string>>({}); const [active,setActive]=useState(()=>{const first=initial.grid.flat().find(Boolean) as Cell|undefined;return first?`${first.row},${first.col}`:''}); const [direction,setDirection]=useState<Direction>('across'); const [seconds,setSeconds]=useState(0); const [solved,setSolved]=useState(false); const [collaboratorCount,setCollaboratorCount]=useState(0); const [selfId,setSelfId]=useState(''); const [participants,setParticipants]=useState<LivePresence[]>([]); const [socketStatus,setSocketStatus]=useState<'connecting'|'live'|'offline'>('connecting'); const socket=useRef<WebSocket|null>(null);
  const isLive=Boolean(sessionId);
  const cells=useMemo(()=>puzzle.grid.flat().filter(Boolean) as Cell[],[puzzle]); const activeCell=cells.find(c=>`${c.row},${c.col}`===active); const activeEntry=useMemo(()=>activeCell ? puzzle.entries.find(e=>activeCell.entryIds.includes(e.id)&&e.direction===direction)||puzzle.entries.find(e=>activeCell.entryIds.includes(e.id)) : puzzle.entries[0],[activeCell,direction,puzzle.entries]);
  useEffect(()=>{if(!puzzle.options.timer||solved)return;const id=setInterval(()=>setSeconds(s=>s+1),1000);return()=>clearInterval(id)},[puzzle.options.timer,solved]);
  useEffect(()=>{if(!sessionId)return;const ws=new WebSocket(`${api.url.replace(/^http/,'ws')}/ws/sessions/${sessionId}`);socket.current=ws;ws.onopen=()=>setSocketStatus('live');ws.onerror=()=>setSocketStatus('offline');ws.onclose=()=>{setSocketStatus('offline');setParticipants([])};ws.onmessage=e=>{const data=JSON.parse(e.data);if(data.type==='state'){setValues(data.values||{});setSelfId(data.selfId||'')}if(data.type==='cell')setValues(v=>({...v,[data.key]:data.value}));if(data.type==='state'||data.type==='presence'){setCollaboratorCount(data.count||0);setParticipants(Array.isArray(data.participants)?data.participants:[])}};return()=>ws.close()},[sessionId]);
  useEffect(()=>{if(!isLive||socketStatus!=='live'||!active||!activeEntry)return;socket.current?.send(JSON.stringify({type:'focus',key:active,entryId:activeEntry.id}))},[isLive,socketStatus,active,activeEntry]);
  const setCell=useCallback((key:string,value:string)=>{setValues(v=>{const next={...v,[key]:value};if(cells.every(c=>next[`${c.row},${c.col}`]===c.letter))setSolved(true);return next});if(socket.current?.readyState===WebSocket.OPEN)socket.current.send(JSON.stringify({type:'cell',key,value}))},[cells]);
  function entryCells(entry:Entry){return [...entry.answer].map((_,i)=>puzzle.grid[entry.row+(entry.direction==='down'?i:0)]?.[entry.col+(entry.direction==='across'?i:0)]).filter(Boolean) as Cell[]}
  function focus(key:string){setActive(key);requestAnimationFrame(()=>document.querySelector<HTMLElement>(`[data-cell-key="${key}"]`)?.focus())}
  function pick(cell:Cell){const key=`${cell.row},${cell.col}`;if(key===active&&cell.entryIds.length>1)setDirection(d=>d==='across'?'down':'across');else{focus(key);const e=puzzle.entries.find(x=>cell.entryIds.includes(x.id));if(e)setDirection(e.direction)}}
  function move(delta:number,entry=activeEntry){if(!entry)return;const list=entryCells(entry);const index=list.findIndex(c=>`${c.row},${c.col}`===active);const next=list[Math.max(0,Math.min(list.length-1,index+delta))];if(next)focus(`${next.row},${next.col}`)}
  function keydown(e:React.KeyboardEvent,cell:Cell){if(/^[a-zA-Z]$/.test(e.key)){e.preventDefault();setCell(`${cell.row},${cell.col}`,e.key.toUpperCase());move(1)}else if(e.key==='Backspace'){e.preventDefault();if(values[`${cell.row},${cell.col}`])setCell(`${cell.row},${cell.col}`,'');else move(-1)}else if(e.key.startsWith('Arrow')){e.preventDefault();const dr=e.key==='ArrowDown'?1:e.key==='ArrowUp'?-1:0,dc=e.key==='ArrowRight'?1:e.key==='ArrowLeft'?-1:0;const next=puzzle.grid[cell.row+dr]?.[cell.col+dc];if(next)pick(next)}}
  function focusEntry(entry:Entry){setDirection(entry.direction);focus(`${entry.row},${entry.col}`)}
  const progress=Math.round(cells.filter(c=>values[`${c.row},${c.col}`]).length/cells.length*100);const across=puzzle.entries.filter(e=>e.direction==='across'),down=puzzle.entries.filter(e=>e.direction==='down');const remotePresence=participants.filter(person=>person.id!==selfId);
  return <>{shell}<main className="play-page"><header className="play-header"><div><p className="eyebrow">{isLive?'LIVE COLLABORATIVE SOLVE — CONNECTED AUTOMATICALLY':'SOLO GAME'}</p><h1>{puzzle.title}</h1><p>{puzzle.description}</p></div><div className="play-stats"><strong>{progress}%</strong><span>{puzzle.options.timer?`${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}`:'Timer off'}</span>{isLive&&<span className={`socket-${socketStatus}`}>{socketStatus === 'live' ? `${collaboratorCount} connected · Live` : socketStatus === 'connecting' ? 'Connecting…' : 'Offline'}</span>}</div></header><div className="play-layout"><section className="player-grid"><Grid puzzle={puzzle} values={values} active={active} activeEntry={activeEntry} remotePresence={remotePresence} onCell={pick} onKey={keydown}/><div className="current-clue"><span>{activeEntry?.id}</span><strong>{activeEntry?.clue}</strong><em>{activeEntry?.direction}</em></div><div className="player-tools">{puzzle.options.hints&&<button onClick={()=>{const c=activeEntry&&entryCells(activeEntry).find(x=>!values[`${x.row},${x.col}`]);if(c)setCell(`${c.row},${c.col}`,c.letter)}}>Hint</button>}<button onClick={()=>window.print()}>Print puzzle</button></div></section><aside className="all-clues"><EntryList title="Across" entries={across} activeId={activeEntry?.id} onPick={focusEntry}/><EntryList title="Down" entries={down} activeId={activeEntry?.id} onPick={focusEntry}/></aside></div>{solved&&<div className="solved-backdrop"><section className="solved-card"><div className="stamp">SOLVED</div><h2>You filled every square.</h2><button className="make-button" onClick={()=>setSolved(false)}>Admire the finished grid</button></section></div>}</main></>;
}

function BoxShareDialog({initial,onClose,onUpdated}:{initial:Puzzle;onClose:()=>void;onUpdated:(puzzle:Puzzle)=>void}){
  const [puzzle,setPuzzle]=useState(initial);const [sessions,setSessions]=useState<LiveSession[]>([]);const [busy,setBusy]=useState(false);const [message,setMessage]=useState('');const [error,setError]=useState('');
  useEffect(()=>{api.listSessions(initial.id).then(setSessions).catch(e=>setError(e instanceof Error?e.message:'Could not load live links.'))},[initial.id]);
  async function saveSettings(next:Puzzle){setPuzzle(next);onUpdated(next);try{const saved=await api.save(next);setPuzzle(saved);onUpdated(saved)}catch(e){setError(e instanceof Error?e.message:'Could not save sharing settings.')}}
  async function copySolo(){setError('');let next=puzzle;if(next.visibility==='private'){next={...next,visibility:'unlisted'};await saveSettings(next)}await navigator.clipboard.writeText(`${location.origin}${location.pathname}#/play/${next.id}`);setMessage('Solo game link copied.')}
  async function createLive(){setBusy(true);setError('');try{const created=await api.createSession(puzzle.id);setSessions(list=>[created,...list]);await navigator.clipboard.writeText(`${location.origin}${location.pathname}#/live/${created.id}`);setMessage(`${created.label} created and copied.`)}catch(e){setError(e instanceof Error?e.message:'Could not create a live link.')}finally{setBusy(false)}}
  async function renameLive(session:LiveSession){try{const updated=await api.renameSession(puzzle.id,session.id,session.label);setSessions(list=>list.map(item=>item.id===updated.id?updated:item))}catch(e){setError(e instanceof Error?e.message:'Could not rename that live link.')}}
  async function deleteLive(session:LiveSession){if(!window.confirm(`Delete ${session.label}? Its link will stop working.`))return;setBusy(true);setError('');try{await api.revokeSession(puzzle.id,session.id);setSessions(list=>list.filter(item=>item.id!==session.id));setMessage(`${session.label} deleted.`)}catch(e){setError(e instanceof Error?e.message:'Could not delete that live link.')}finally{setBusy(false)}}
  const optionLabels:Record<keyof PlayerOptions,string>={letterCheck:'Letter checking',wordCheck:'Word checking',puzzleCheck:'Puzzle checking',hints:'Hints',revealLetter:'Reveal letter',revealWord:'Reveal word',immediateErrors:'Show errors immediately',timer:'Timer'};
  return <div className="modal-backdrop" onMouseDown={onClose}><section className="share-card" role="dialog" aria-modal="true" aria-label={`Share ${puzzle.title}`} onMouseDown={e=>e.stopPropagation()}><header><div><p className="eyebrow">SHARE PUZZLE</p><h2>Solo and live links</h2></div><button className="modal-close" onClick={onClose} aria-label="Close share menu">×</button></header><section className="share-section"><div><h3>Solo game</h3><p>One clean game link. Each visitor gets their own empty board.</p></div><label>Access<select value={puzzle.visibility} onChange={e=>void saveSettings({...puzzle,visibility:e.target.value as Puzzle['visibility']})}><option value="private">Private</option><option value="unlisted">Anyone with the link</option><option value="public">Anyone + Puzzle Shelf</option></select></label><button className="copy-link" onClick={copySolo}>{puzzle.visibility==='private'?'Enable link & copy':'Copy solo link'}</button></section><section className="share-section live-links"><div><h3>Live sessions</h3><p>Each link has its own saved, real-time collaborative board.</p></div><button className="new-live-link" disabled={busy} onClick={createLive}>{busy?'Working…':'+ Create live link'}</button>{sessions.map(session=>{const percent=session.totalSquares?Math.round(session.filledSquares/session.totalSquares*100):0;return <div className="live-link-row" key={session.id}><div className="live-link-identity"><input aria-label={`Name for ${session.label}`} value={session.label} onChange={e=>setSessions(list=>list.map(item=>item.id===session.id?{...item,label:e.target.value}:item))} onBlur={()=>renameLive(session)}/><small>{session.filledSquares} / {session.totalSquares} squares · {percent}%</small></div><a href={`#/live/${session.id}`} target="_blank">Open</a><button onClick={async()=>{await navigator.clipboard.writeText(`${location.origin}${location.pathname}#/live/${session.id}`);setMessage(`${session.label} copied.`)}}>Copy link</button><button className="delete-live-link" disabled={busy} onClick={()=>deleteLive(session)}>Delete</button></div>})}</section><details className="share-assistance"><summary>Player settings</summary><div>{(Object.keys(optionLabels) as Array<keyof PlayerOptions>).map(key=><label key={key}><input type="checkbox" checked={puzzle.options[key]} onChange={e=>void saveSettings({...puzzle,options:{...puzzle.options,[key]:e.target.checked}})}/>{optionLabels[key]}</label>)}</div></details>{message&&<Status>{message}</Status>}{error&&<Status error>{error}</Status>}</section></div>;
}
function PuzzleCards({puzzles, empty, canEdit, onShare}: {puzzles:Puzzle[]; empty:string; canEdit:boolean; onShare?:(puzzle:Puzzle)=>void}) { const [copiedId,setCopiedId]=useState('');async function share(puzzle:Puzzle){if(canEdit&&onShare)return onShare(puzzle);await navigator.clipboard.writeText(`${location.origin}${location.pathname}#/play/${puzzle.id}`);setCopiedId(puzzle.id);window.setTimeout(()=>setCopiedId(current=>current===puzzle.id?'':current),1800)}return puzzles.length ? <div className="puzzle-cards">{puzzles.map(p=><article key={p.id}><div className="card-grid">{p.grid.slice(0,5).flatMap((row,r)=>row.slice(0,5).map((c,i)=><i key={`${r}-${i}`} className={c?'':'off'}/>))}</div><div><span className="privacy-chip">{p.visibility}</span><h2>{p.title}</h2><p>{p.description||p.topic}</p><small>{p.difficulty} · {p.rows}×{p.cols} · {p.playCount||0} plays</small></div><footer><a href={`#/play/${p.id}`}>Play</a>{canEdit&&<a href={`#/edit/${p.id}`}>Edit</a>}<button className={copiedId===p.id?'action-success':''} onClick={()=>share(p)}>{copiedId===p.id?'Copied!':'Share'}</button></footer></article>)}</div> : <div className="empty-note"><p className="scribble">Blank page!</p><h2>{empty}</h2>{canEdit&&<a className="primary-link" href="#/">Make a crossword</a>}</div>; }
function Collection({kind, shell}: {kind:'box'|'shelf'; shell: React.ReactNode}) { const [puzzles,setPuzzles]=useState<Puzzle[]>([]);const [query,setQuery]=useState('');const [sharePuzzle,setSharePuzzle]=useState<Puzzle|null>(null);useEffect(()=>{(kind==='box'?api.listMine():api.listPublic()).then(setPuzzles).catch(()=>setPuzzles([]))},[kind]);const filtered=puzzles.filter(p=>`${p.title} ${p.topic}`.toLowerCase().includes(query.toLowerCase()));function updated(next:Puzzle){setPuzzles(list=>list.map(item=>item.id===next.id?next:item));setSharePuzzle(next)}return <>{shell}<main className="collection-page"><header><p className="scribble">{kind==='box'?'Your saved scribbles':'Crosswords from the community'}</p><h1>{kind==='box'?'My Puzzle Box':'Puzzle Shelf'}</h1><p>{kind==='box'?'Saved to your account on every device.':'Pick a fresh puzzle and settle in.'}</p><input type="search" placeholder="Search puzzles…" value={query} onChange={e=>setQuery(e.target.value)}/></header><PuzzleCards puzzles={filtered} empty={kind==='box'?'Your puzzle box is waiting.':'No public puzzles on the shelf yet.'} canEdit={kind==='box'} onShare={setSharePuzzle}/></main>{sharePuzzle&&<BoxShareDialog initial={sharePuzzle} onClose={()=>setSharePuzzle(null)} onUpdated={updated}/>}</>; }

export default function CrosswordApp() {
  const [current,setCurrent]=useState(route()); const [user,setUser]=useState<User|null|undefined>(undefined); const [puzzle,setPuzzle]=useState<Puzzle|null>(null); const [loadedFor,setLoadedFor]=useState(''); const [loadError,setLoadError]=useState(''); const [settings,setSettings]=useState(false);
  useEffect(()=>{api.me().then(setUser)},[]); useEffect(()=>{const change=()=>setCurrent(route());window.addEventListener('hashchange',change);return()=>window.removeEventListener('hashchange',change)},[]);
  useEffect(()=>{if(!current.id)return;const done=(value:Puzzle)=>{setPuzzle(value);setLoadedFor(current.id||'')};const fail=(e:unknown)=>{setPuzzle(null);setLoadedFor(current.id||'');setLoadError(e instanceof Error?e.message:'Puzzle not found')};if(current.view==='live')api.getSession(current.id).then(result=>done(result.puzzle)).catch(fail);else api.get(current.id).then(done).catch(fail)},[current.id,current.view,user]);
  async function logout(){await api.logout();setUser(null);location.hash='/'}
  const shell=<Header user={user||null} compact={current.view==='editor'||current.view==='play'||current.view==='live'} onSettings={()=>setSettings(true)} onLogout={logout}/>;
  const overlay=user&&settings?<Settings user={user} onClose={()=>setSettings(false)}/>:null;
  if(user===undefined)return <>{shell}<main className="loading-page"><p className="scribble">Opening the puzzle book…</p></main></>;
  if(current.view==='shelf')return <><Collection kind="shelf" shell={shell}/>{overlay}</>;
  if(current.view==='play'){if(current.id&&puzzle&&loadedFor===current.id)return <><Player initial={puzzle} shell={shell}/>{overlay}</>;return <>{shell}<main className="loading-page"><p className="scribble">{loadedFor===current.id?loadError:'Opening the solo game…'}</p></main>{overlay}</>}
  if(current.view==='live'){if(current.id&&puzzle&&loadedFor===current.id)return <><Player initial={puzzle} shell={shell} sessionId={current.id}/>{overlay}</>;return <>{shell}<main className="loading-page"><p className="scribble">{loadedFor===current.id?loadError:'Joining the live puzzle…'}</p></main>{overlay}</>}
  if(!user)return <Auth onAuth={setUser}/>;
  if(current.view==='box')return <><Collection kind="box" shell={shell}/>{overlay}</>;
  if(current.view==='editor'){if(current.id&&puzzle&&loadedFor===current.id)return <><Editor initial={puzzle} shell={shell} onSettings={()=>setSettings(true)}/>{overlay}</>;return <>{shell}<main className="loading-page"><p className="scribble">{loadedFor===current.id?loadError:'Opening your workshop…'}</p></main>{overlay}</>}
  return <><Maker user={user} onSettings={()=>setSettings(true)} onCreated={p=>{setPuzzle(p);setLoadedFor(p.id);location.hash=`/edit/${p.id}`}} shell={shell}/>{overlay}</>;
}
