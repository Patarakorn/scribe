import { describe, expect, it } from 'vitest';

import { canSeek, openInAppLabel, PLAYER_ORIGIN, playable, playerHeight, playerSource, readPlayerMessage, seekScript, toggleScript } from '@/lib/player-logic';

describe('what can be played inside Scribe', () => {
  it('reads the video out of a YouTube, TikTok or Instagram link', () => {
    expect(playable('https://www.youtube.com/watch?v=t00lperm123')).toEqual({ kind: 'youtube', id: 't00lperm123', url: 'https://www.youtube.com/watch?v=t00lperm123' });
    expect(playable('https://youtu.be/t00lperm123')?.id).toBe('t00lperm123');
    expect(playable('https://www.tiktok.com/@moves/video/7301234567890123456')).toMatchObject({ kind: 'tiktok', id: '7301234567890123456' });
    expect(playable('https://www.instagram.com/reel/C8tokyoEats/')).toMatchObject({ kind: 'instagram', id: 'C8tokyoEats' });
  });

  it('has nothing to play for a web page, a link without a video, or no link', () => {
    expect(playable('https://example.com/a-long-read')).toBeNull();
    expect(playable('https://www.youtube.com/@agentlab')).toBeNull();
    expect(playable('https://vm.tiktok.com/ZMabc123/')).toBeNull();
    expect(playable(null)).toBeNull();
    expect(playable('')).toBeNull();
  });

  it('knows which players can start at a moment', () => {
    expect(canSeek('youtube')).toBe(true);
    expect(canSeek('tiktok')).toBe(true);
    expect(canSeek('instagram')).toBe(false);
  });
});

describe('the page a player runs in', () => {
  const youtube = playable('https://www.youtube.com/watch?v=t00lperm123')!;

  it('gives YouTube a real address to be embedded from, and the moment to start at', () => {
    const page = playerSource(youtube, 134);
    expect(page.baseUrl).toBe(PLAYER_ORIGIN);
    expect(PLAYER_ORIGIN).toBe('https://com.percemato.scribe');
    expect(page.html).toContain('https://www.youtube.com/iframe_api');
    expect(page.html).toContain('"t00lperm123"');
    expect(page.html).toContain('"start":134');
    expect(page.html).toContain('"playsinline":1');
    expect(page.html).toContain(`"origin":"${PLAYER_ORIGIN}"`);
  });

  it('starts from the beginning when no moment is given', () => {
    expect(playerSource(youtube, 0).html).toContain('"start":0');
    expect(playerSource(youtube, -4).html).toContain('"start":0');
    expect(playerSource(youtube, 12.8).html).toContain('"start":12');
  });

  it('uses TikTok’s own player and Instagram’s own embed', () => {
    const tiktok = playerSource(playable('https://www.tiktok.com/@moves/video/7301234567890123456')!, 20);
    expect(tiktok.html).toContain('https://www.tiktok.com/player/v1/7301234567890123456');
    expect(tiktok.html).toContain('var START = 20');
    const reel = playerSource(playable('https://www.instagram.com/reel/C8tokyoEats/')!, 14);
    expect(reel.html).toContain('https://www.instagram.com/reel/C8tokyoEats/embed');
  });

  it('never lets the id break out of the page', () => {
    // Ids are checked when the link is read, so only letters, digits, "-" and "_" get this far.
    expect(playable('https://www.youtube.com/watch?v=abc"<script>')).toBeNull();
    expect(playable('https://www.instagram.com/reel/abc"onload=x/')?.id ?? '').not.toContain('"');
  });

  it('is as tall as the kind of video needs', () => {
    expect(playerHeight('youtube', 345)).toBe(200);
    expect(playerHeight('youtube', 393)).toBe(221);
    expect(playerHeight('tiktok', 345)).toBe(560);
    expect(playerHeight('instagram', 300)).toBe(533);
  });
});

describe('talking to a player', () => {
  it('asks it to jump and to play or pause', () => {
    expect(seekScript(134)).toBe('window.scribePlayer&&window.scribePlayer.seek(134);true;');
    expect(seekScript(12.9)).toBe('window.scribePlayer&&window.scribePlayer.seek(12);true;');
    expect(seekScript(-3)).toBe('window.scribePlayer&&window.scribePlayer.seek(0);true;');
    expect(seekScript(Number.NaN)).toBe('window.scribePlayer&&window.scribePlayer.seek(0);true;');
    expect(toggleScript()).toBe('window.scribePlayer&&window.scribePlayer.toggle();true;');
  });

  it('reads what the player reports', () => {
    expect(readPlayerMessage('{"type":"ready"}')).toEqual({ type: 'ready' });
    expect(readPlayerMessage('{"type":"time","current":134.4,"duration":848}')).toEqual({ type: 'time', current: 134.4, duration: 848 });
    expect(readPlayerMessage('{"type":"time","current":3}')).toEqual({ type: 'time', current: 3, duration: null });
    expect(readPlayerMessage('{"type":"state","playing":true}')).toEqual({ type: 'state', playing: true, ended: false });
    expect(readPlayerMessage('{"type":"state","playing":false,"ended":true}')).toEqual({ type: 'state', playing: false, ended: true });
    expect(readPlayerMessage('{"type":"error","code":153}')).toEqual({ type: 'error', code: 153 });
  });

  it('ignores anything else a page might send', () => {
    expect(readPlayerMessage('not json')).toBeNull();
    expect(readPlayerMessage('{"type":"navigate","url":"https://evil.example"}')).toBeNull();
    expect(readPlayerMessage('{"type":"time","current":"soon"}')).toBeNull();
    expect(readPlayerMessage('null')).toBeNull();
  });
});

describe('opening the video where it came from', () => {
  it('names the app', () => {
    expect(openInAppLabel('youtube')).toBe('Open in YouTube');
    expect(openInAppLabel('instagram')).toBe('Open in Instagram');
    expect(openInAppLabel('tiktok')).toBe('Open in TikTok');
    expect(openInAppLabel('web')).toBe('Open link');
    expect(openInAppLabel(null)).toBe('Open link');
  });
});
