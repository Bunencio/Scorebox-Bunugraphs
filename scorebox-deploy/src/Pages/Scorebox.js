import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import LoadingSpinner from '../Component/LoadingSpinner';
import { fetchScoreboxData } from '../api/scoreboxApi';
import { useMediaQuery } from '../hooks/useMediaQuery';
import logo from '../images/logo.png';
import '../CSS/Matchup.css';
import '../CSS/Scorebox.css';

const REFRESH_MS = 5000;
const LEAGUES = ['ALL', 'MLB', 'MiLB', 'Double-A', 'LMB'];

const C = {
  surface: '#0d0f12', surface2: '#14171b', surface3: '#1b1f24',
  border: 'rgba(255,255,255,0.08)', borderStr: 'rgba(255,255,255,0.16)',
  text: '#f5f7fa', soft: '#bcc3cb', muted: '#8f99a4', dim: '#64748b',
  gold: '#f7c948', goldSoft: 'rgba(247,201,72,0.14)', goldStr: 'rgba(247,201,72,0.35)',
  accent: '#57c84d', accentSoft: 'rgba(87,200,77,0.14)',
  red: '#ef4444', blue: '#60a5fa', blueSoft: 'rgba(96,165,250,0.12)',
};

/* ── Sub-components ───────────────────────────────────────────────── */

const Diamond = ({ on1, on2, on3, size = 26 }) => {
  const d = size * 0.30;
  const cx = size / 2, cy = size / 2, off = size * 0.28;
  const base = (x, y, active) => (
    <rect x={x - d/2} y={y - d/2} width={d} height={d} rx={1.5}
          transform={`rotate(45 ${x} ${y})`}
          fill={active ? C.gold : 'rgba(255,255,255,0.06)'}
          stroke={active ? C.goldStr : 'rgba(255,255,255,0.12)'}
          strokeWidth={active ? 1.4 : 0.8} />
  );
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      {base(cx, cy - off, on2)}
      {base(cx + off, cy, on1)}
      {base(cx - off, cy, on3)}
    </svg>
  );
};

const OutDots = ({ outs = 0 }) => (
  <div style={{ display: 'flex', gap: 3 }}>
    {[0, 1, 2].map((i) => (
      <div key={i} style={{
        width: 6, height: 6, borderRadius: '50%',
        background: i < outs ? C.gold : 'rgba(255,255,255,0.05)',
        border: `1px solid ${i < outs ? C.goldStr : C.border}`,
      }} />
    ))}
  </div>
);

const CountDots = ({ label, count, max, color }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
    <span style={{ fontSize: '0.52rem', color: C.dim, width: 7, fontWeight: 700 }}>{label}</span>
    {Array.from({ length: max }, (_, i) => (
      <div key={i} style={{
        width: 5, height: 5, borderRadius: '50%',
        background: i < count ? color : 'rgba(255,255,255,0.05)',
        border: `1px solid ${i < count ? color : C.border}`,
      }} />
    ))}
  </div>
);

/* ── Play-by-play classification (uses structured API fields) ────── */
const EXTRA_HITS = new Set(['double', 'triple']);
const HIT_EVENTS = new Set(['single', 'double', 'triple', 'home_run']);

function classifyPlay(play) {
  if (!play?.result) return null;
  const lastPitch = play.playEvents?.[play.playEvents.length - 1];
  const isInPlay = lastPitch?.details?.isInPlay === true;
  const pitchDesc = (lastPitch?.details?.description || '').toLowerCase();
  const event = play.result.event || '';
  const eventType = play.result.eventType || '';
  const rbi = play.result.rbi || 0;
  const isOut = play.result.isOut === true;
  const batter = play.matchup?.batter?.fullName || '';
  const desc = play.result.description || '';

  // ── Strikeout (not in play — batter didn't make contact) ──
  if (eventType === 'strikeout' || eventType === 'strikeout_double_play') {
    const isLooking = pitchDesc.includes('called strike');
    const isDp = eventType === 'strikeout_double_play';
    return {
      type: 'strikeout', event, eventType, rbi: 0, batter, desc, scored: [],
      phase1Label: isLooking ? 'CALLED STRIKE THREE' : 'SWINGING STRIKE THREE',
      phase1Color: '#f87171',
      phase2Label: isDp ? 'STRIKEOUT · DP' : 'STRIKEOUT',
      phase2Color: '#f87171', phase2Icon: 'K',
      duration: 5000, ts: Date.now(),
    };
  }

  // ── Walk / HBP (not in play — free base) ──
  if (eventType === 'walk' || eventType === 'hit_by_pitch' || eventType === 'intent_walk') {
    return {
      type: 'walk', event, eventType, rbi, batter, desc, scored: [],
      phase1Label: eventType === 'hit_by_pitch' ? 'HIT BY PITCH' : rbi > 0 ? 'BASES LOADED WALK' : 'BALL FOUR',
      phase1Color: rbi > 0 ? '#f7c948' : '#8f99a4',
      phase2Label: rbi > 0 ? `${event.toUpperCase()} · ${rbi} RBI` : event.toUpperCase(),
      phase2Color: rbi > 0 ? '#4ade80' : '#8f99a4',
      duration: rbi > 0 ? 7000 : 4000, ts: Date.now(),
    };
  }

  // ── Everything below requires ball in play ──
  if (!isInPlay) return null;

  let phase1Label, phase1Color;
  if (pitchDesc.includes('in play, run')) { phase1Label = 'IN PLAY, RUN(S)'; phase1Color = '#f7c948'; }
  else if (pitchDesc.includes('in play, no out')) { phase1Label = 'IN PLAY, NO OUT'; phase1Color = '#4ade80'; }
  else if (pitchDesc.includes('in play, out')) { phase1Label = 'IN PLAY, OUT(S)'; phase1Color = '#f87171'; }
  else { phase1Label = 'IN PLAY'; phase1Color = '#f5f7fa'; }

  let phase2Label, phase2Color, phase2Icon, type;
  if (eventType === 'home_run') {
    type = 'homerun'; phase2Label = rbi >= 4 ? 'GRAND SLAM' : 'HOME RUN'; phase2Color = '#f7c948'; phase2Icon = '💥';
  } else if (isOut && rbi > 0) {
    type = 'out-run'; phase2Label = `${event.toUpperCase()} · ${rbi} RBI`; phase2Color = '#f7c948';
  } else if (isOut) {
    const isDp = eventType.includes('double_play') || event.toLowerCase().includes('double play');
    type = 'out'; phase2Label = isDp ? 'DOUBLE PLAY' : event.toUpperCase(); phase2Color = '#f87171'; phase2Icon = '✕';
  } else if (rbi > 0) {
    type = 'hit-rbi'; phase2Label = `${event.toUpperCase()} · ${rbi} RBI`; phase2Color = '#4ade80';
  } else if (EXTRA_HITS.has(eventType)) {
    type = 'extra-hit'; phase2Label = event.toUpperCase(); phase2Color = '#60a5fa'; phase2Icon = '⚡';
  } else {
    type = 'hit'; phase2Label = event.toUpperCase(); phase2Color = '#4ade80';
  }

  const runners = (play.runners || []).filter(r => r.movement?.end === 'score');
  const scored = runners.map(r => r.details?.runner?.fullName).filter(Boolean);
  const duration = type === 'homerun' ? 12000 : type === 'out-run' ? 9000 : rbi > 0 ? 9000 : type === 'out' ? 7000 : 8000;

  return { type, event, eventType, rbi, batter, desc, scored, phase1Label, phase1Color, phase2Label, phase2Color, phase2Icon, duration, ts: Date.now() };
}

/* ── Two-phase play overlay ───────────────────────────────────────── */
const PlayOverlay = ({ play }) => {
  const [phase, setPhase] = useState(0);
  const playIdRef = useRef(null);

  useEffect(() => {
    if (!play) { setPhase(0); playIdRef.current = null; return; }
    if (play.ts === playIdRef.current) return;
    playIdRef.current = play.ts;
    setPhase(1);
    const t = setTimeout(() => setPhase(2), 3000);
    return () => clearTimeout(t);
  }, [play]);

  if (!play || phase === 0) return null;
  const isHR = play.type === 'homerun';
  const isOut = play.type === 'out';
  const isInn = play.type === 'inning-change';
  const isK = play.type === 'strikeout';
  const isWalk = play.type === 'walk';

  // ── Strikeout overlay — single phase, big K ──
  if (isK) return (
    <div style={{ position:'absolute',inset:0,zIndex:10,display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',borderRadius:14,pointerEvents:'none',background:'rgba(248,113,113,0.10)',backdropFilter:'blur(2px)',animation:'sb-overlay-in 0.25s ease-out' }}>
      {phase === 1 && (
        <>
          <div style={{ position:'absolute',inset:0,borderRadius:14,border:'2px solid #f87171',opacity:0.3,animation:'sb-border-pulse 1s ease-in-out infinite' }} />
          <div style={{ fontSize:'0.72rem',fontWeight:800,letterSpacing:'0.12em',color:'#f87171',opacity:0.7,animation:'sb-slide-up 0.25s ease-out' }}>{play.phase1Label}</div>
          <div style={{ marginTop:8,display:'flex',gap:6 }}>{[0,1,2].map(i=><div key={i} style={{ width:4,height:4,borderRadius:'50%',background:'#f87171',animation:`sb-dot-wave 1s ease-in-out ${i*0.2}s infinite` }} />)}</div>
        </>
      )}
      {phase === 2 && (
        <>
          <div style={{ fontSize:'2.4rem',fontWeight:900,color:'#f87171',fontFamily:'Georgia,serif',fontStyle:'italic',textShadow:'0 0 30px rgba(248,113,113,0.5)',animation:'sb-dramatic-in 0.5s cubic-bezier(0.34,1.56,0.64,1)' }}>K</div>
          <div style={{ fontSize:'0.82rem',fontWeight:800,color:'#f87171',letterSpacing:'0.08em',marginTop:2,animation:'sb-slide-up 0.3s ease-out 0.1s both' }}>{play.phase2Label}</div>
          {play.batter && <div style={{ fontSize:'0.66rem',color:C.dim,fontWeight:600,marginTop:4,animation:'sb-slide-up 0.3s ease-out 0.2s both' }}>{play.batter}</div>}
        </>
      )}
    </div>
  );

  // ── Walk / HBP overlay — single phase ──
  if (isWalk) return (
    <div style={{ position:'absolute',inset:0,zIndex:10,display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',borderRadius:14,pointerEvents:'none',background:play.rbi>0?'rgba(74,222,128,0.10)':'rgba(143,153,164,0.06)',backdropFilter:'blur(1.5px)',animation:'sb-overlay-in 0.25s ease-out' }}>
      {phase === 1 && (
        <>
          <div style={{ fontSize:'1.1rem',fontWeight:900,letterSpacing:'0.14em',color:play.phase1Color,textShadow:`0 0 20px ${play.phase1Color}40`,animation:'sb-dramatic-in 0.4s cubic-bezier(0.34,1.56,0.64,1)' }}>{play.phase1Label}</div>
          {play.batter && <div style={{ marginTop:8,fontSize:'0.66rem',color:C.muted,fontWeight:600,animation:'sb-slide-up 0.3s ease-out 0.2s both' }}>{play.batter}</div>}
        </>
      )}
      {phase === 2 && (
        <>
          <div style={{ fontSize:'1.2rem',fontWeight:900,letterSpacing:'0.08em',color:play.phase2Color,textShadow:`0 0 20px ${play.phase2Color}40`,animation:'sb-dramatic-in 0.4s cubic-bezier(0.34,1.56,0.64,1)' }}>{play.phase2Label}</div>
          {play.batter && <div style={{ fontSize:'0.66rem',color:C.dim,fontWeight:600,marginTop:4,animation:'sb-slide-up 0.3s ease-out 0.1s both' }}>{play.batter}</div>}
          {play.rbi>0 && <div style={{ marginTop:6,padding:'3px 10px',borderRadius:8,background:'rgba(74,222,128,0.15)',border:'1px solid rgba(74,222,128,0.30)',fontSize:'0.72rem',fontWeight:800,color:'#4ade80',animation:'sb-slide-up 0.3s ease-out 0.2s both' }}>+{play.rbi} RBI</div>}
        </>
      )}
    </div>
  );

  if (isInn) return (
    <div style={{ position:'absolute',inset:0,zIndex:10,display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',borderRadius:14,pointerEvents:'none',background:'rgba(96,165,250,0.10)',backdropFilter:'blur(3px)',animation:'sb-overlay-in 0.3s ease-out' }}>
      <div style={{ fontSize:'0.62rem',fontWeight:800,letterSpacing:'0.14em',color:'#f87171',opacity:0.7,marginBottom:6,animation:'sb-slide-up 0.3s ease-out' }}>3 OUTS</div>
      <div style={{ width:50,height:2,borderRadius:1,background:'rgba(96,165,250,0.30)',marginBottom:8 }} />
      <div style={{ fontSize:'1.1rem',fontWeight:900,letterSpacing:'0.10em',color:'#60a5fa',textShadow:'0 0 20px rgba(96,165,250,0.4)',animation:'sb-slide-up 0.35s ease-out 0.1s both' }}>CHANGE OF SIDES</div>
      <div style={{ fontSize:'1.3rem',fontWeight:900,color:'#f5f7fa',marginTop:6,animation:'sb-slide-up 0.4s ease-out 0.2s both' }}>{play.phase2Label}</div>
    </div>
  );

  const bg = phase === 1 ? `${play.phase1Color}12` : isHR ? 'rgba(247,201,72,0.22)' : isOut ? 'rgba(248,113,113,0.12)' : 'rgba(74,222,128,0.10)';

  return (
    <div style={{ position:'absolute',inset:0,zIndex:10,display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',borderRadius:14,pointerEvents:'none',background:bg,backdropFilter:phase===2&&isHR?'blur(5px)':'blur(2px)',transition:'background 0.5s ease' }}>
      {phase === 1 && (
        <>
          <div style={{ position:'absolute',inset:0,borderRadius:14,border:`2px solid ${play.phase1Color}`,opacity:0.4,animation:'sb-border-pulse 1.2s ease-in-out infinite' }} />
          <div style={{ fontSize:'1.4rem',fontWeight:900,letterSpacing:'0.16em',color:play.phase1Color,textShadow:`0 0 30px ${play.phase1Color}60`,animation:'sb-dramatic-in 0.5s cubic-bezier(0.34,1.56,0.64,1)' }}>{play.phase1Label}</div>
          <div style={{ marginTop:10,display:'flex',gap:6 }}>{[0,1,2,3,4].map(i=><div key={i} style={{ width:4,height:4,borderRadius:'50%',background:play.phase1Color,animation:`sb-dot-wave 1.4s ease-in-out ${i*0.15}s infinite` }} />)}</div>
          {play.batter && <div style={{ marginTop:10,fontSize:'0.68rem',color:C.muted,fontWeight:600,animation:'sb-slide-up 0.4s ease-out 0.3s both' }}>{play.batter} at bat</div>}
        </>
      )}
      {phase === 2 && (
        <>
          <div style={{ fontSize:'0.56rem',fontWeight:800,letterSpacing:'0.12em',color:play.phase1Color,opacity:0.5,marginBottom:3,animation:'sb-slide-up 0.2s ease-out' }}>{play.phase1Label}</div>
          <div style={{ fontSize:isHR?'2.0rem':'1.3rem',fontWeight:900,letterSpacing:isHR?'0.12em':'0.08em',color:play.phase2Color,textShadow:`0 0 30px ${play.phase2Color}60`,animation:isHR?'sb-hr-shake 0.6s cubic-bezier(0.34,1.56,0.64,1)':'sb-dramatic-in 0.4s cubic-bezier(0.34,1.56,0.64,1)' }}>{play.phase2Label}</div>
          {play.batter && <div style={{ fontSize:'0.68rem',color:C.dim,fontWeight:600,marginTop:4,animation:'sb-slide-up 0.3s ease-out 0.1s both' }}>{play.batter}</div>}
          {isOut && <div style={{ marginTop:8,width:30,height:30,borderRadius:'50%',border:'2.5px solid #f87171',display:'flex',alignItems:'center',justifyContent:'center',fontSize:'1rem',fontWeight:900,color:'#f87171',animation:'sb-slide-up 0.25s ease-out 0.15s both' }}>✕</div>}
          {isHR && <><div style={{ marginTop:10,fontSize:'2.8rem',animation:'sb-hr-pop 0.7s cubic-bezier(0.34,1.56,0.64,1) 0.15s both',filter:'drop-shadow(0 0 12px rgba(247,201,72,0.4))' }}>⚾💥</div>{play.rbi>0&&<div style={{ marginTop:4,fontSize:'0.82rem',fontWeight:800,color:'#fde68a',animation:'sb-slide-up 0.3s ease-out 0.3s both' }}>{play.rbi} RBI</div>}</>}
          {!isHR&&play.rbi>0&&<div style={{ marginTop:6,padding:'3px 10px',borderRadius:8,background:'rgba(74,222,128,0.15)',border:'1px solid rgba(74,222,128,0.30)',fontSize:'0.72rem',fontWeight:800,color:'#4ade80',animation:'sb-slide-up 0.3s ease-out 0.2s both' }}>+{play.rbi} RBI</div>}
        </>
      )}
    </div>
  );
};

/* ── Play log — last 3 plays ──────────────────────────────────────── */
const PlayLog = ({ plays }) => {
  if (!plays?.length) return null;
  return (
    <div style={{ borderTop:`1px solid ${C.border}`,padding:'4px 10px',display:'flex',flexDirection:'column',gap:2 }}>
      {plays.slice(-3).reverse().map((p,i) => (
        <div key={i} style={{ display:'flex',alignItems:'center',gap:6,fontSize:'0.58rem',color:i===0?C.soft:C.dim,opacity:i===0?1:0.5 }}>
          <span style={{ width:5,height:5,borderRadius:'50%',background:p.phase1Color||C.dim,flexShrink:0 }} />
          <span style={{ fontWeight:800,color:p.phase2Color,minWidth:55,fontSize:'0.60rem' }}>{p.phase2Label||p.event||'?'}</span>
          <span style={{ color:C.dim }}>·</span>
          <span style={{ flex:1,whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis',color:C.dim }}>{p.batter}{p.rbi>0?` · ${p.rbi} RBI`:''}</span>
        </div>
      ))}
    </div>
  );
};

/* ── Game Card with play-by-play animation ────────────────────────── */

const EventOverlay = ({ event }) => {
  if (!event) return null;
  const isHR = event.type === 'homerun';
  const isFinal = event.type === 'final';
  const isInning = event.type === 'inning' || event.inningText;
  const isRun = event.type === 'run';

  const bg = isFinal ? 'rgba(148,163,184,0.16)'
    : isHR ? 'rgba(247,201,72,0.18)'
    : isInning && !isRun ? 'rgba(96,165,250,0.12)'
    : 'rgba(87,200,77,0.10)';

  const overlayClass = isFinal ? 'scorebox-overlay-inning'
    : isHR ? 'scorebox-overlay-hr'
    : isInning && !isRun ? 'scorebox-overlay-inning'
    : 'scorebox-overlay-run';

  return (
    <div className={overlayClass} style={{
      position: 'absolute', inset: 0, zIndex: 10,
      display: 'flex', flexDirection: 'column',
      alignItems: 'center', justifyContent: 'center',
      borderRadius: 14, pointerEvents: 'none',
      background: bg, backdropFilter: isHR || isFinal ? 'blur(3px)' : 'blur(1px)',
    }}>
      {isFinal && (
        <>
          <div style={{
            fontSize: '1.4rem', fontWeight: 900, letterSpacing: '0.10em',
            color: '#f5f7fa',
            textShadow: '0 0 20px rgba(255,255,255,0.3)',
            animation: 'scorebox-inning-slide 0.4s ease-out',
          }}>
            GAME OVER
          </div>
          {event.text && (
            <div style={{
              fontSize: '0.78rem', color: '#94a3b8', fontWeight: 700,
              marginTop: 6, letterSpacing: '0.04em',
              animation: 'scorebox-inning-slide 0.5s ease-out 0.1s both',
            }}>
              {event.text}
            </div>
          )}
        </>
      )}
      {isHR && (
        <>
          <div style={{
            fontSize: '1.8rem', fontWeight: 900, letterSpacing: '0.08em',
            color: '#f7c948',
            textShadow: '0 0 30px rgba(247,201,72,0.6), 0 0 60px rgba(247,201,72,0.3)',
            animation: 'scorebox-hr-text 0.6s cubic-bezier(0.34,1.56,0.64,1)',
          }}>
            HOME RUN
          </div>
          <div style={{ fontSize: '1.4rem', marginTop: 2 }}>&#9918;&#128165;</div>
          {event.text && (
            <div style={{ fontSize: '0.72rem', color: '#fde68a', fontWeight: 700, marginTop: 4, letterSpacing: '0.06em' }}>
              {event.text}
            </div>
          )}
        </>
      )}
      {event.inningText && !isHR && !isFinal && (
        <div style={{
          fontSize: '1.1rem', fontWeight: 800, letterSpacing: '0.1em',
          color: '#60a5fa',
          textShadow: '0 0 20px rgba(96,165,250,0.4)',
          animation: 'scorebox-inning-slide 0.4s ease-out',
        }}>
          {event.inningText}
        </div>
      )}
      {isRun && !isHR && !isFinal && !event.inningText && (
        <div style={{
          fontSize: '0.9rem', fontWeight: 800, color: '#4ade80',
          textShadow: '0 0 16px rgba(74,222,128,0.4)',
          letterSpacing: '0.06em',
        }}>
          RUN SCORED
        </div>
      )}
    </div>
  );
};

const GameCard = React.memo(({ game, isWatched, onToggleWatch, event, playEvent, playLog }) => {
  const live = game.isLive;
  const final = game.isFinal;
  const aw = (game.awayScore ?? 0) > (game.homeScore ?? 0);
  const hw = (game.homeScore ?? 0) > (game.awayScore ?? 0);

  const borderColor = isWatched ? C.goldStr
    : live ? 'rgba(87,200,77,0.25)' : C.border;

  const awayBatting = live && game.isTopInning === true;
  const homeBatting = live && game.isTopInning === false;

  const TeamRow = ({ abbr, name, record, score, winning, scored, batting }) => (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 8, padding: '5px 0',
      borderLeft: batting ? `3px solid ${C.accent}` : '3px solid transparent',
      paddingLeft: batting ? 5 : 8,
      transition: 'border-color 0.3s, padding-left 0.3s',
    }}>
      <span style={{
        width: 32, fontSize: '0.72rem', fontWeight: 800,
        color: batting ? C.accent : C.muted, textAlign: 'center', flexShrink: 0,
        transition: 'color 0.3s',
      }}>{abbr}</span>
      <span style={{
        flex: 1, fontSize: '0.84rem', fontWeight: 600,
        color: winning ? C.text : C.soft,
        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
      }}>
        {name}
        {record && <span style={{ fontSize: '0.58rem', color: C.dim, marginLeft: 5 }}>({record})</span>}
      </span>
      <span
        className={scored ? 'scorebox-score-bump' : ''}
        style={{
          fontSize: '1.25rem', fontWeight: 800, minWidth: 26, textAlign: 'right',
          color: score != null ? (winning ? C.accent : C.text) : C.dim,
          fontVariantNumeric: 'tabular-nums',
          display: 'inline-block',
        }}>
        {score ?? '–'}
      </span>
    </div>
  );

  return (
    <div className={event ? 'scorebox-card-flash' : ''} style={{
      background: C.surface2,
      border: `1px solid ${borderColor}`,
      borderRadius: 14,
      overflow: 'hidden',
      transition: 'border-color 0.2s',
      boxShadow: live ? '0 0 18px -8px rgba(87,200,77,0.12)' : 'none',
      position: 'relative',
    }}>
      <PlayOverlay play={playEvent || event} />
      {/* Header */}
      <div style={{
        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        padding: '5px 12px',
        background: live ? 'rgba(87,200,77,0.04)' : C.surface3,
        borderBottom: `1px solid ${C.border}`,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            onClick={(e) => { e.stopPropagation(); onToggleWatch(game.id); }}
            style={{
              background: 'none', border: 'none', cursor: 'pointer',
              padding: 0, fontSize: '0.85rem', lineHeight: 1,
              color: isWatched ? C.gold : C.dim,
            }}
          >{isWatched ? '\u2605' : '\u2606'}</button>
          <span style={{
            padding: '2px 7px', borderRadius: 6,
            background: C.goldSoft, fontSize: '0.58rem',
            fontWeight: 800, color: C.gold, letterSpacing: '0.08em',
          }}>{game.league}</span>
        </div>
        <div style={{
          display: 'flex', alignItems: 'center', gap: 5,
          fontSize: '0.66rem', fontWeight: 700,
          color: live ? C.accent : final ? C.muted : C.blue,
        }}>
          {live && (
            <span style={{
              width: 6, height: 6, borderRadius: '50%',
              background: C.accent, flexShrink: 0,
              animation: 'scorebox-pulse 1.5s ease-in-out infinite',
            }} />
          )}
          {game.statusDisplay}
        </div>
      </div>

      {/* Score body */}
      <div style={{ padding: '4px 12px 8px', display: 'flex', alignItems: 'center', gap: 8 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <TeamRow abbr={game.awayAbbr} name={game.awayTeam} record={game.awayRecord}
                   score={game.awayScore} winning={aw} scored={event?.side === 'away'} batting={awayBatting} />
          <div style={{ height: 1, background: C.border, margin: '0 32px 0 0' }} />
          <TeamRow abbr={game.homeAbbr} name={game.homeTeam} record={game.homeRecord}
                   score={game.homeScore} winning={hw} scored={event?.side === 'home'} batting={homeBatting} />
        </div>

        {live && (
          <div style={{
            display: 'flex', flexDirection: 'column', alignItems: 'center',
            gap: 4, paddingLeft: 8, borderLeft: `1px solid ${C.border}`,
          }}>
            <Diamond on1={game.onFirst} on2={game.onSecond} on3={game.onThird} size={26} />
            <OutDots outs={game.outs ?? 0} />
            {(Number.isFinite(game.balls) || Number.isFinite(game.strikes)) && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <CountDots label="B" count={game.balls ?? 0} max={4} color={C.accent} />
                <CountDots label="S" count={game.strikes ?? 0} max={3} color={C.red} />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Linescore */}
      {game.innings?.length > 0 && (live || final) && (
        <div style={{
          borderTop: `1px solid ${C.border}`,
          padding: '5px 8px', overflowX: 'auto',
        }}>
          <table style={{
            width: '100%', borderCollapse: 'collapse',
            fontSize: '0.60rem', fontVariantNumeric: 'tabular-nums',
          }}>
            <thead>
              <tr>
                <th style={{ width: 30, textAlign: 'left', color: C.dim, fontWeight: 700, padding: '1px 3px' }}></th>
                {game.innings.map((inn) => (
                  <th key={inn.num} style={{
                    textAlign: 'center', fontWeight: 700, padding: '1px 0', width: 16,
                    color: inn.num === game.currentInning ? C.blue : C.dim,
                  }}>{inn.num}</th>
                ))}
                <th style={{ textAlign: 'center', fontWeight: 800, color: C.soft, width: 20, paddingLeft: 4, borderLeft: `1px solid ${C.border}` }}>R</th>
                <th style={{ textAlign: 'center', fontWeight: 800, color: C.muted, width: 20 }}>H</th>
                <th style={{ textAlign: 'center', fontWeight: 800, color: C.muted, width: 20 }}>E</th>
              </tr>
            </thead>
            <tbody>
              {[
                { abbr: game.awayAbbr, innings: game.innings.map(i => i.away), r: game.awayScore, h: game.awayHits, e: game.awayErrors, w: aw },
                { abbr: game.homeAbbr, innings: game.innings.map(i => i.home), r: game.homeScore, h: game.homeHits, e: game.homeErrors, w: hw },
              ].map((row) => (
                <tr key={row.abbr}>
                  <td style={{ fontWeight: 700, color: row.w ? C.text : C.muted, padding: '2px 3px' }}>{row.abbr}</td>
                  {row.innings.map((val, idx) => (
                    <td key={idx} style={{
                      textAlign: 'center', padding: '2px 0',
                      color: val != null ? (val > 0 ? C.soft : C.dim) : 'rgba(255,255,255,0.04)',
                      fontWeight: game.innings[idx]?.num === game.currentInning ? 700 : 400,
                    }}>{val ?? '·'}</td>
                  ))}
                  <td style={{ textAlign: 'center', fontWeight: 800, color: row.w ? C.accent : C.text, paddingLeft: 4, borderLeft: `1px solid ${C.border}` }}>{row.r ?? '–'}</td>
                  <td style={{ textAlign: 'center', color: C.muted }}>{row.h ?? '–'}</td>
                  <td style={{ textAlign: 'center', color: C.muted }}>{row.e ?? '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Play log */}
      {live && playLog?.length > 0 && <PlayLog plays={playLog} />}

      {game.venue && (
        <div style={{ padding: '2px 12px 5px', fontSize: '0.56rem', color: C.dim, textAlign: 'center' }}>
          {game.venue}
        </div>
      )}
    </div>
  );
});

/* ── Watchlist persistence ────────────────────────────────────────── */
const WL_KEY = 'scorebox_watchlist';
const loadWL = () => { try { return new Set(JSON.parse(localStorage.getItem(WL_KEY) || '[]')); } catch { return new Set(); } };
const saveWL = (s) => { try { localStorage.setItem(WL_KEY, JSON.stringify([...s])); } catch {} };

/* ── Page ─────────────────────────────────────────────────────────── */

const Scorebox = () => {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [leagueFilter, setLeagueFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [lastRefresh, setLastRefresh] = useState(null);
  const [watchlist, setWatchlist] = useState(loadWL);
  const [watchOnly, setWatchOnly] = useState(false);
  const [gameEvents, setGameEvents] = useState({});
  const [playEvents, setPlayEvents] = useState({});
  const [playLogs, setPlayLogs] = useState({});
  const prevStateRef = useRef({});
  const prevPlaysRef = useRef({});
  const intervalRef = useRef(null);

  const isMobile = useMediaQuery('(max-width: 768px)');
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Lock body scroll while mobile drawer is open
  useEffect(() => {
    if (!isMobile) return;
    document.body.style.overflow = drawerOpen ? 'hidden' : '';
    return () => { document.body.style.overflow = ''; };
  }, [drawerOpen, isMobile]);

  const toggleWatch = useCallback((id) => {
    setWatchlist((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      saveWL(next);
      return next;
    });
  }, []);

  const fetchScores = useCallback(async (spin = false) => {
    if (spin) setLoading(true);
    try {
      const newData = await fetchScoreboxData();

      const prev = prevStateRef.current;
      const events = {};
      (newData.games || []).forEach((g) => {
        const old = prev[g.id];
        if (!old) { prev[g.id] = { away: g.awayScore, home: g.homeScore, inn: g.currentInning, top: g.isTopInning, outs: g.outs, status: g.status }; return; }

        const awayScored = g.awayScore != null && old.away != null && g.awayScore > old.away;
        const homeScored = g.homeScore != null && old.home != null && g.homeScore > old.home;
        const runsAdded = awayScored ? (g.awayScore - old.away) : homeScored ? (g.homeScore - old.home) : 0;
        const side = awayScored ? 'away' : homeScored ? 'home' : null;

        const basesNowEmpty = !g.onFirst && !g.onSecond && !g.onThird;
        const isHomeRun = side && runsAdded >= 1 && basesNowEmpty;

        const innChanged = (g.currentInning != null && old.inn != null && g.currentInning !== old.inn) ||
                           (g.isTopInning != null && old.top != null && g.isTopInning !== old.top);

        const threeOuts = g.outs === 0 && old.outs != null && old.outs > 0 && innChanged;

        const gameEnded = g.isFinal && old.status === 'live';
        if (gameEnded) {
          const winner = (g.homeScore ?? 0) >= (g.awayScore ?? 0) ? g.homeAbbr : g.awayAbbr;
          const winScore = Math.max(g.homeScore ?? 0, g.awayScore ?? 0);
          const loseScore = Math.min(g.homeScore ?? 0, g.awayScore ?? 0);
          events[g.id] = { type: 'final', side: null, text: `FINAL · ${winner} wins ${winScore}-${loseScore}`, duration: 6000 };
        } else if (isHomeRun) {
          const team = side === 'away' ? g.awayAbbr : g.homeAbbr;
          events[g.id] = { type: 'homerun', side, text: `HOME RUN! ${team}`, duration: 5000 };
        } else if (side) {
          events[g.id] = { type: 'run', side, text: '', duration: 2000 };
        }

        if ((innChanged || threeOuts) && !gameEnded) {
          const half = g.isTopInning ? 'TOP' : 'BOT';
          const label = innChanged ? `${half} ${g.currentInning}` : 'END OF INNING';
          if (!events[g.id] || events[g.id].type !== 'homerun') {
            events[g.id] = { ...events[g.id], type: events[g.id]?.type || 'inning', inningText: label, duration: 3000 };
          } else {
            events[g.id].inningText = label;
          }
        }

        prev[g.id] = { away: g.awayScore, home: g.homeScore, inn: g.currentInning, top: g.isTopInning, outs: g.outs, status: g.status };
      });
      prevStateRef.current = prev;

      if (Object.keys(events).length > 0) {
        setGameEvents((prev) => ({ ...prev, ...events }));
        Object.entries(events).forEach(([id, evt]) => {
          setTimeout(() => {
            setGameEvents((p) => { const n = { ...p }; delete n[id]; return n; });
          }, evt.duration || 3000);
        });
      }

      setData(newData); setError(null); setLastRefresh(new Date());

      const liveGames = (newData.games || []).filter(g => g.isLive && (g.league === 'MLB' || g.league === 'MiLB'));
      if (liveGames.length > 0) {
        Promise.allSettled(liveGames.map(g =>
          axios.get(`https://statsapi.mlb.com/api/v1.1/game/${g.id}/feed/live`, { timeout: 6000 })
        )).then(feeds => {
          const prev = prevPlaysRef.current;
          const newPlays = {};
          const newLogs = { ...playLogs };
          feeds.forEach((r, i) => {
            if (r.status !== 'fulfilled') return;
            const game = liveGames[i];
            const ld = r.value.data?.liveData;
            if (!ld) return;
            const curInning = ld.linescore?.currentInning;
            const curTop = ld.linescore?.isTopInning;
            const prevState = prev[game.id] || { idx: 0, inning: null, isTop: null };
            const allPlays = ld.plays?.allPlays || [];
            let newestIdx = prevState.idx;
            let lastDur = 0;
            for (let j = allPlays.length - 1; j >= 0 && j > prevState.idx - 5; j--) {
              const p = allPlays[j];
              if (!p.about?.isComplete) continue;
              if (p.atBatIndex <= prevState.idx) continue;
              const cl = classifyPlay(p);
              if (cl) {
                cl.side = game.isTopInning ? 'away' : 'home';
                if (p.atBatIndex > newestIdx) { newPlays[game.id] = cl; lastDur = cl.duration; newestIdx = p.atBatIndex; }
                if (!newLogs[game.id]) newLogs[game.id] = [];
                newLogs[game.id] = [...newLogs[game.id], cl].slice(-3);
              }
            }
            const innChanged = prevState.inning != null && (curInning !== prevState.inning || curTop !== prevState.isTop);
            if (innChanged) {
              const half = curTop ? 'TOP' : 'BOT';
              const innEvt = { type:'inning-change',phase1Label:'3 OUTS',phase1Color:'#60a5fa',phase2Label:`${half} ${curInning}`,phase2Color:'#60a5fa',event:'Change of Sides',batter:null,rbi:0,desc:null,scored:[],duration:5000,ts:Date.now()+1 };
              if (newPlays[game.id]) {
                const d = lastDur || 6000;
                setTimeout(() => { setPlayEvents(pe=>({...pe,[game.id]:innEvt})); setTimeout(()=>setPlayEvents(p=>{const n={...p};delete n[game.id];return n}),innEvt.duration); }, d);
              } else { newPlays[game.id] = innEvt; }
              if (!newLogs[game.id]) newLogs[game.id] = [];
              newLogs[game.id] = [...newLogs[game.id], innEvt].slice(-3);
            }
            prev[game.id] = { idx: Math.max(newestIdx, prevState.idx), inning: curInning, isTop: curTop };
          });
          prevPlaysRef.current = prev;
          setPlayLogs(newLogs);
          if (Object.keys(newPlays).length > 0) {
            setPlayEvents(pe => ({ ...pe, ...newPlays }));
            Object.entries(newPlays).forEach(([id, evt]) => {
              if (evt.type === 'inning-change' && newPlays[id] !== evt) return;
              setTimeout(() => setPlayEvents(p => { const n = { ...p }; delete n[id]; return n; }), evt.duration);
            });
          }
        }).catch(() => {});
      }
    } catch (e) { if (!data) setError(e.message); }
    finally { setLoading(false); }
  }, [data, playLogs]);

  useEffect(() => { fetchScores(true); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!autoRefresh) { if (intervalRef.current) clearInterval(intervalRef.current); return; }
    intervalRef.current = setInterval(() => fetchScores(false), REFRESH_MS);
    return () => clearInterval(intervalRef.current);
  }, [autoRefresh, fetchScores]);

  const filtered = useMemo(() => {
    if (!data?.games) return [];
    let g = data.games;
    if (watchOnly) g = g.filter((x) => watchlist.has(x.id));
    if (leagueFilter !== 'ALL') g = g.filter((x) => x.league === leagueFilter);
    if (statusFilter === 'LIVE') g = g.filter((x) => x.isLive);
    else if (statusFilter === 'SCHEDULED') g = g.filter((x) => x.isScheduled);
    else if (statusFilter === 'FINAL') g = g.filter((x) => x.isFinal);
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      g = g.filter((x) => x.awayTeam.toLowerCase().includes(q) || x.homeTeam.toLowerCase().includes(q) || x.awayAbbr.toLowerCase().includes(q) || x.homeAbbr.toLowerCase().includes(q));
    }
    return g;
  }, [data, leagueFilter, statusFilter, searchQuery, watchOnly, watchlist]);

  const counts = useMemo(() => {
    if (!data?.games) return { live: 0, scheduled: 0, final: 0, total: 0 };
    const g = data.games;
    return { live: g.filter(x => x.isLive).length, scheduled: g.filter(x => x.isScheduled).length, final: g.filter(x => x.isFinal).length, total: g.length };
  }, [data]);

  const Pill = ({ label, count, active, onClick }) => (
    <button className={`sidebar-tab ${active ? 'active' : ''}`} onClick={onClick}
      style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
      {label}
      {count !== '' && <span style={{
        padding: '0 5px', borderRadius: 8, fontSize: '0.58rem', fontWeight: 700,
        background: active ? C.goldSoft : 'rgba(255,255,255,0.06)',
        color: active ? C.gold : C.dim,
      }}>{count}</span>}
    </button>
  );

  if (loading && !data) return <div className="scorebox-root"><LoadingSpinner /></div>;

  const STATUS_OPTS = [
    { label: 'All',   value: 'ALL',       count: counts.total },
    { label: 'Live',  value: 'LIVE',      count: counts.live },
    { label: 'Sched', value: 'SCHEDULED', count: counts.scheduled },
    { label: 'Final', value: 'FINAL',     count: counts.final },
  ];

  return (
    <div className="scorebox-root">

      {/* ── Header ───────────────────────────────────────────────── */}
      <div className="sb-header">
        <div className="sb-header-content">
          <div className="sb-header-brand">
            <img src={logo} alt="Bunugraphs" className="sb-logo" />
            <div>
              <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                <span style={{ fontSize: '0.70rem', fontWeight: 800, letterSpacing: '0.07em', color: C.gold, textTransform: 'uppercase' }}>Scorebox</span>
                {data?.liveCount > 0 && (
                  <span className="sb-live-pill">
                    <span className="sb-live-dot-anim" />
                    {data.liveCount} LIVE
                  </span>
                )}
              </div>
              <h1 className="sb-h1">Live Scoreboard</h1>
              {!isMobile && (
                <p className="sb-header-meta">
                  Real-time scores · MLB, MiLB, Double-A &amp; LMB
                 
                </p>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ── Mobile sticky top bar ────────────────────────────────── */}
      {isMobile && (
        <div className="sb-mobile-topbar">
          {/* Search + Filters button */}
          <div className="sb-mobile-controls">
            <input
              type="search"
              className="sb-mobile-search"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search team or city…"
            />
            <button className="sb-filter-btn" onClick={() => setDrawerOpen(true)}>
              <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true">
                <path d="M1 3.5h13M3.5 7.5h8M6 11.5h3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
              </svg>
              Filters
              {(watchOnly || !autoRefresh) && <span className="sb-filter-badge" />}
            </button>
          </div>
          {/* League chips */}
          <div className="sb-chips-row">
            {LEAGUES.map(l => (
              <button
                key={l}
                className={`sb-chip${leagueFilter === l ? ' sb-chip--active' : ''}`}
                onClick={() => setLeagueFilter(l)}
              >
                {l}
                <span className="sb-chip-count">{l === 'ALL' ? counts.total : (data?.leagueCounts?.[l] || 0)}</span>
              </button>
            ))}
          </div>
          {/* Status chips */}
          <div className="sb-chips-row">
            {STATUS_OPTS.map(s => (
              <button
                key={s.value}
                className={`sb-chip${statusFilter === s.value ? ' sb-chip--active' : ''}${s.value === 'LIVE' && s.count > 0 ? ' sb-chip--live' : ''}`}
                onClick={() => setStatusFilter(s.value)}
              >
                {s.value === 'LIVE' && s.count > 0 && <span className="sb-inline-dot" />}
                {s.label}
                <span className="sb-chip-count">{s.count}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ── Main layout ──────────────────────────────────────────── */}
      <div className="matchup-layout">

        {/* Desktop sidebar */}
        {!isMobile && (
          <aside className="matchup-sidebar">
            <div className="matchup-sidebar-sticky">
              <div className="sidebar-card">
                <p className="sidebar-eyebrow">League</p>
                <div className="sidebar-tabs">
                  {LEAGUES.map((l) => (
                    <Pill key={l} label={l}
                      count={l === 'ALL' ? counts.total : (data?.leagueCounts?.[l] || 0)}
                      active={leagueFilter === l} onClick={() => setLeagueFilter(l)} />
                  ))}
                </div>
              </div>

              <div className="sidebar-card">
                <p className="sidebar-eyebrow">Status</p>
                <div className="sidebar-tabs">
                  {STATUS_OPTS.map(s => (
                    <Pill key={s.value} label={s.label} count={s.count}
                      active={statusFilter === s.value} onClick={() => setStatusFilter(s.value)} />
                  ))}
                </div>
              </div>

              <div className="sidebar-card">
                <p className="sidebar-eyebrow">
                  Watchlist
                  {watchlist.size > 0 && (
                    <span style={{ marginLeft: 6, padding: '1px 6px', borderRadius: 8, fontSize: '0.58rem', fontWeight: 700, background: C.goldSoft, color: C.gold, border: `1px solid ${C.goldStr}` }}>{watchlist.size}</span>
                  )}
                </p>
                <div className="sidebar-tabs">
                  <Pill label="All Games" count="" active={!watchOnly} onClick={() => setWatchOnly(false)} />
                  <button className={`sidebar-tab ${watchOnly ? 'active' : ''}`}
                    onClick={() => setWatchOnly(true)} disabled={watchlist.size === 0}
                    style={{ opacity: watchlist.size === 0 ? 0.35 : 1 }}>
                    Watching ({watchlist.size})
                  </button>
                  {watchlist.size > 0 && (
                    <button onClick={() => { setWatchlist(new Set()); saveWL(new Set()); setWatchOnly(false); }}
                      style={{ padding: '3px 8px', borderRadius: 8, background: 'rgba(239,68,68,0.06)', border: '1px solid rgba(239,68,68,0.15)', color: '#f87171', fontSize: '0.64rem', fontWeight: 700, cursor: 'pointer' }}>
                      Clear
                    </button>
                  )}
                </div>
                <p className="sidebar-helper-text">Click ☆ on any card to track it.</p>
              </div>

              <div className="sidebar-card">
                <p className="sidebar-eyebrow">Search</p>
                <input type="text" value={searchQuery} onChange={e => setSearchQuery(e.target.value)}
                  placeholder="Team or city…"
                  style={{ width: '100%', padding: '8px 12px', background: 'rgba(255,255,255,0.04)', border: `1px solid ${C.border}`, borderRadius: 10, color: C.text, fontSize: '0.82rem', outline: 'none' }}
                  onFocus={e => e.target.style.borderColor = C.goldStr}
                  onBlur={e => e.target.style.borderColor = C.border} />
              </div>

              <div className="sidebar-card">
                <p className="sidebar-eyebrow">Live Updates</p>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button onClick={() => setAutoRefresh(v => !v)} style={{ padding: '5px 12px', borderRadius: 10, background: autoRefresh ? C.accentSoft : 'rgba(255,255,255,0.04)', border: `1px solid ${autoRefresh ? 'rgba(87,200,77,0.30)' : C.border}`, color: autoRefresh ? C.accent : C.dim, fontSize: '0.76rem', fontWeight: 700, cursor: 'pointer' }}>{autoRefresh ? 'ON' : 'OFF'}</button>
                  <button onClick={() => fetchScores(false)} style={{ padding: '5px 12px', borderRadius: 10, background: C.blueSoft, border: `1px solid rgba(96,165,250,0.20)`, color: C.blue, fontSize: '0.76rem', fontWeight: 700, cursor: 'pointer' }}>Refresh</button>
                </div>
                {lastRefresh && <p style={{ marginTop: 4, fontSize: '0.62rem', color: C.dim }}>Last: {lastRefresh.toLocaleTimeString()}</p>}
              </div>

              {error && (
                <div style={{ padding: '10px 14px', borderRadius: 10, background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.20)', color: '#f87171', fontSize: '0.78rem', fontWeight: 600 }}>
                  API error: {error}
                </div>
              )}
            </div>
          </aside>
        )}

        {/* Game cards */}
        <section className="matchup-main">
          {filtered.length === 0 && !loading && (
            <p style={{ textAlign: 'center', padding: 48, color: C.dim, fontSize: '0.92rem' }}>No games match your filters.</p>
          )}
          <div className="scorebox-grid">
            {filtered.map(game => (
              <GameCard key={game.id} game={game}
                isWatched={watchlist.has(game.id)}
                onToggleWatch={toggleWatch}
                event={gameEvents[game.id] || null}
                playEvent={playEvents[game.id] || null}
                playLog={playLogs[game.id] || []} />
            ))}
          </div>
        </section>
      </div>

      {/* ── Mobile bottom drawer ─────────────────────────────────── */}
      {isMobile && (
        <>
          <div
            className={`sb-overlay${drawerOpen ? ' sb-overlay--open' : ''}`}
            onClick={() => setDrawerOpen(false)}
          />
          <div className={`sb-drawer${drawerOpen ? ' sb-drawer--open' : ''}`}>
            <div className="sb-drawer-grip" onClick={() => setDrawerOpen(false)}>
              <div className="sb-drawer-handle" />
            </div>
            <p className="sb-drawer-title">Filters &amp; Settings</p>
            <div className="sb-drawer-body">

              {/* Watchlist */}
              <div className="sb-drawer-section">
                <p className="sidebar-eyebrow">
                  Watchlist
                  {watchlist.size > 0 && (
                    <span style={{ marginLeft: 6, padding: '1px 6px', borderRadius: 8, fontSize: '0.58rem', fontWeight: 700, background: C.goldSoft, color: C.gold, border: `1px solid ${C.goldStr}` }}>{watchlist.size}</span>
                  )}
                </p>
                <div className="sb-drawer-chips">
                  <button className={`sb-chip${!watchOnly ? ' sb-chip--active' : ''}`} onClick={() => setWatchOnly(false)}>All Games</button>
                  <button className={`sb-chip${watchOnly ? ' sb-chip--active' : ''}`}
                    onClick={() => setWatchOnly(true)} disabled={watchlist.size === 0}
                    style={{ opacity: watchlist.size === 0 ? 0.35 : 1 }}>
                    Watching ({watchlist.size})
                  </button>
                  {watchlist.size > 0 && (
                    <button onClick={() => { setWatchlist(new Set()); saveWL(new Set()); setWatchOnly(false); }}
                      style={{ padding: '7px 13px', borderRadius: 999, background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.20)', color: '#f87171', fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer' }}>
                      Clear all
                    </button>
                  )}
                </div>
                <p className="sidebar-helper-text">Tap ☆ on any card to track it.</p>
              </div>

              {/* Live updates */}
              <div className="sb-drawer-section">
                <p className="sidebar-eyebrow">Live Updates</p>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button onClick={() => setAutoRefresh(v => !v)}
                    style={{ flex: 1, padding: '12px', borderRadius: 12, background: autoRefresh ? C.accentSoft : 'rgba(255,255,255,0.04)', border: `1px solid ${autoRefresh ? 'rgba(87,200,77,0.30)' : C.border}`, color: autoRefresh ? C.accent : C.dim, fontSize: '0.85rem', fontWeight: 700, cursor: 'pointer' }}>
                    Auto-refresh: {autoRefresh ? 'ON' : 'OFF'}
                  </button>
                  <button onClick={() => { fetchScores(false); setDrawerOpen(false); }}
                    style={{ padding: '12px 16px', borderRadius: 12, background: C.blueSoft, border: `1px solid rgba(96,165,250,0.20)`, color: C.blue, fontSize: '0.85rem', fontWeight: 700, cursor: 'pointer' }}>
                    Refresh
                  </button>
                </div>
                {lastRefresh && <p style={{ marginTop: 6, fontSize: '0.70rem', color: C.dim }}>Last updated: {lastRefresh.toLocaleTimeString()}</p>}
              </div>

              {error && (
                <div style={{ padding: '12px 14px', borderRadius: 10, background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.20)', color: '#f87171', fontSize: '0.82rem', fontWeight: 600 }}>
                  Error: {error}
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* ── Footer ───────────────────────────────────────────────── */}
      <footer style={{ borderTop: `1px solid ${C.border}`, padding: '18px 24px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, background: C.surface }}>
        <img src={logo} alt="Bunugraphs" style={{ width: 24, height: 24, borderRadius: 4, opacity: 0.85 }} />
        <span style={{ fontSize: '0.78rem', color: C.muted, fontWeight: 600 }}>
          Powered by <span style={{ color: C.soft, fontWeight: 800 }}>Bunugraphs</span>
        </span>
      </footer>
    </div>
  );
};

export default Scorebox;
