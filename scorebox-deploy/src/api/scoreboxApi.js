import axios from 'axios';

const MLB_API = 'https://statsapi.mlb.com/api/v1';

// sportId → league label used in Scorebox filters
const SPORT_LEAGUE = { 1: 'MLB', 11: 'MiLB', 12: 'Double-A', 21: 'LMB' };
const SPORT_IDS = '1,11,12,21';

function todayEST() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
}

function statusOf(game) {
  const state = game.status?.abstractGameState;
  const detail = game.status?.detailedState || '';
  if (state === 'Live' || detail === 'In Progress' || detail.includes('Delay')) return 'live';
  if (state === 'Final' || detail.startsWith('Final') || detail === 'Game Over') return 'final';
  return 'scheduled';
}

function statusDisplay(game, status) {
  if (status === 'final') return 'FINAL';
  if (status === 'live') {
    const ls = game.linescore;
    if (!ls?.currentInning) return 'LIVE';
    const half = ls.isTopInning ? 'TOP' : 'BOT';
    return `${half} ${ls.currentInning}`;
  }
  if (game.gameDate) {
    return new Date(game.gameDate).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return 'Scheduled';
}

function transformGame(game) {
  const status = statusOf(game);
  const ls = game.linescore || {};
  const offense = ls.offense || {};
  const away = game.teams?.away || {};
  const home = game.teams?.home || {};
  const sportId = game.sport?.id ?? game.teams?.home?.team?.sport?.id ?? 1;

  const innings = (ls.innings || []).map(inn => ({
    num: inn.num,
    away: inn.away?.runs ?? null,
    home: inn.home?.runs ?? null,
  }));

  return {
    id: game.gamePk,
    league: SPORT_LEAGUE[sportId] || 'MLB',
    status,
    isLive: status === 'live',
    isFinal: status === 'final',
    isScheduled: status === 'scheduled',
    statusDisplay: statusDisplay(game, status),

    awayTeam: away.team?.name || '',
    awayAbbr: away.team?.abbreviation || '',
    awayScore: away.score ?? null,
    awayRecord: away.leagueRecord ? `${away.leagueRecord.wins}-${away.leagueRecord.losses}` : null,
    awayHits: ls.teams?.away?.hits ?? null,
    awayErrors: ls.teams?.away?.errors ?? null,

    homeTeam: home.team?.name || '',
    homeAbbr: home.team?.abbreviation || '',
    homeScore: home.score ?? null,
    homeRecord: home.leagueRecord ? `${home.leagueRecord.wins}-${home.leagueRecord.losses}` : null,
    homeHits: ls.teams?.home?.hits ?? null,
    homeErrors: ls.teams?.home?.errors ?? null,

    currentInning: ls.currentInning ?? null,
    isTopInning: ls.isTopInning ?? null,
    outs: ls.outs ?? 0,
    balls: ls.balls ?? null,
    strikes: ls.strikes ?? null,

    onFirst: !!offense.first,
    onSecond: !!offense.second,
    onThird: !!offense.third,

    innings,
    venue: game.venue?.name || null,
  };
}

export async function fetchScoreboxData() {
  const date = todayEST();
  const url = `${MLB_API}/schedule?sportId=${SPORT_IDS}&date=${date}`
    + `&hydrate=team(record,sport),linescore(matchup,runners),decisions`
    + `&gameType=R,F,D,L,W,C,P,A,S,N`;

  const resp = await axios.get(url, { timeout: 12000 });
  const games = [];

  for (const dateEntry of (resp.data.dates || [])) {
    for (const game of (dateEntry.games || [])) {
      games.push(transformGame(game));
    }
  }

  const liveCount = games.filter(g => g.isLive).length;
  const leagueCounts = {};
  for (const g of games) {
    leagueCounts[g.league] = (leagueCounts[g.league] || 0) + 1;
  }

  return { games, liveCount, leagueCounts };
}
