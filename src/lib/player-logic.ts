// Playing a saved video where it is (PRD 6.5): which links have a player, the small page that
// player runs in, and what Scribe says to it and hears back. Pure, so it is tested without a phone.
//
// YouTube asks for a real address to be embedded from: an embed loaded from a bare string has no
// Referer and is refused ("error 153"), so the page is given the app's own id as its address.
import { parseLink } from '@scribe/shared/links';

export type PlayerKind = 'youtube' | 'tiktok' | 'instagram';
export type Playable = { kind: PlayerKind; id: string; url: string };

/** The address the player's page says it is: https:// and the app's bundle id. */
export const PLAYER_ORIGIN = 'https://com.percemato.scribe';

const SAFE_ID = /^[A-Za-z0-9_-]{1,40}$/;

/** The video behind a saved link, when its site offers a player. */
export function playable(url: string | null | undefined): Playable | null {
  const link = url ? parseLink(url) : null;
  if (!link?.videoId || !SAFE_ID.test(link.videoId)) return null;
  if (link.platform !== 'youtube' && link.platform !== 'tiktok' && link.platform !== 'instagram') return null;
  return { kind: link.platform, id: link.videoId, url: link.url };
}

/** Instagram's embed always starts from the beginning. */
export const canSeek = (kind: PlayerKind): boolean => kind !== 'instagram';

const whole = (seconds: number) => (Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0);

/** A wide video keeps 16:9 and YouTube's smallest allowed player; an upright one is as tall as the card allows. */
export function playerHeight(kind: PlayerKind, width: number): number {
  if (kind === 'youtube') return Math.max(200, Math.round((width * 9) / 16));
  return Math.min(560, Math.round((width * 16) / 9));
}

const PAGE_HEAD =
  '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">' +
  '<style>html,body{margin:0;height:100%;background:#000;overflow:hidden}#player,iframe{position:absolute;top:0;left:0;width:100%;height:100%;border:0}</style></head><body>';
/** Everything the page tells Scribe goes through here, as one JSON line. */
const SAY = 'function say(m){try{window.ReactNativeWebView.postMessage(JSON.stringify(m))}catch(e){}}';

function youtubePage(id: string, start: number): string {
  const options = JSON.stringify({
    videoId: id,
    width: '100%',
    height: '100%',
    playerVars: { autoplay: 1, playsinline: 1, start, rel: 0, origin: PLAYER_ORIGIN },
  });
  return (
    PAGE_HEAD +
    '<div id="player"></div><script>' +
    SAY +
    `var OPTIONS = ${options};var player=null,timer=null;` +
    'function tick(){if(!player||!player.getCurrentTime)return;say({type:"time",current:player.getCurrentTime()||0,duration:player.getDuration()||null})}' +
    'window.scribePlayer={seek:function(s){if(player&&player.seekTo){player.seekTo(s,true);player.playVideo()}},' +
    'toggle:function(){if(!player||!player.getPlayerState)return;if(player.getPlayerState()===1)player.pauseVideo();else player.playVideo()}};' +
    'function onYouTubeIframeAPIReady(){OPTIONS.events={' +
    'onReady:function(){say({type:"ready"});player.playVideo();timer=setInterval(tick,500)},' +
    'onStateChange:function(e){say({type:"state",playing:e.data===1||e.data===3,ended:e.data===0});tick()},' +
    'onError:function(e){say({type:"error",code:e.data})}};player=new YT.Player("player",OPTIONS)}' +
    '</script><script src="https://www.youtube.com/iframe_api"></script></body></html>'
  );
}

function tiktokPage(id: string, start: number): string {
  return (
    PAGE_HEAD +
    `<iframe id="frame" allow="autoplay; fullscreen; encrypted-media" allowfullscreen src="https://www.tiktok.com/player/v1/${id}?autoplay=1&rel=0&music_info=0&description=0&native_context_menu=0&closed_caption=0"></iframe><script>` +
    SAY +
    `var START = ${start};var frame=document.getElementById("frame"),playing=false,moved=false;` +
    'function tell(type,value){frame.contentWindow.postMessage({type:type,value:value,"x-tiktok-player":true},"*")}' +
    'window.scribePlayer={seek:function(s){tell("seekTo",s);tell("play")},toggle:function(){tell(playing?"pause":"play")}};' +
    'window.addEventListener("message",function(e){var m=e.data;if(typeof m==="string"){try{m=JSON.parse(m)}catch(x){return}}' +
    'if(!m||!m["x-tiktok-player"])return;' +
    'if(m.type==="onPlayerReady"){say({type:"ready"});tell("play")}' +
    'else if(m.type==="onStateChange"){playing=m.value===1;say({type:"state",playing:playing,ended:m.value===0});if(playing&&!moved&&START>0){moved=true;tell("seekTo",START)}}' +
    'else if(m.type==="onCurrentTime"&&m.value){say({type:"time",current:m.value.currentTime||0,duration:m.value.duration||null})}' +
    'else if(m.type==="onError"){say({type:"error",code:0})}});' +
    '</script></body></html>'
  );
}

function instagramPage(id: string): string {
  return (
    PAGE_HEAD +
    `<iframe id="frame" allow="autoplay; fullscreen; encrypted-media" allowfullscreen scrolling="no" src="https://www.instagram.com/reel/${id}/embed/"></iframe><script>` +
    SAY +
    'window.scribePlayer={seek:function(){},toggle:function(){}};' +
    'document.getElementById("frame").addEventListener("load",function(){say({type:"ready"})});' +
    '</script></body></html>'
  );
}

/** The page for one video, starting at a moment where the site can. */
export function playerSource(media: Playable, startSeconds: number): { html: string; baseUrl: string } {
  const start = whole(startSeconds);
  const html = media.kind === 'youtube' ? youtubePage(media.id, start) : media.kind === 'tiktok' ? tiktokPage(media.id, start) : instagramPage(media.id);
  return { html, baseUrl: PLAYER_ORIGIN };
}

export const seekScript = (seconds: number): string => `window.scribePlayer&&window.scribePlayer.seek(${whole(seconds)});true;`;
export const toggleScript = (): string => 'window.scribePlayer&&window.scribePlayer.toggle();true;';

export type PlayerEvent =
  | { type: 'ready' }
  | { type: 'time'; current: number; duration: number | null }
  | { type: 'state'; playing: boolean; ended: boolean }
  | { type: 'error'; code: number };

const number = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** What a player's page said. Anything that is not one of the four messages is dropped. */
export function readPlayerMessage(data: string): PlayerEvent | null {
  let message: unknown;
  try {
    message = JSON.parse(data);
  } catch {
    return null;
  }
  if (typeof message !== 'object' || message === null) return null;
  const said = message as Record<string, unknown>;
  if (said.type === 'ready') return { type: 'ready' };
  if (said.type === 'time' && number(said.current)) return { type: 'time', current: Math.max(0, said.current), duration: number(said.duration) && said.duration > 0 ? said.duration : null };
  if (said.type === 'state' && typeof said.playing === 'boolean') return { type: 'state', playing: said.playing, ended: said.ended === true };
  if (said.type === 'error') return { type: 'error', code: number(said.code) ? said.code : 0 };
  return null;
}

const APPS: Record<string, string> = { youtube: 'YouTube', instagram: 'Instagram', tiktok: 'TikTok' };

/** "Open in YouTube": the way out to the app the video came from. */
export const openInAppLabel = (platform: string | null | undefined): string => (platform && APPS[platform] ? `Open in ${APPS[platform]}` : 'Open link');
