import { describe, expect, it } from 'vitest';

import { clockLabel, clockSeconds, findLink, formatTimedText, linkLabel, linkRawText, linkSourceLine, parseLink, parseTimedText, platformName, readLinkRawText, type ResolvedLink } from '../src/links';

describe('parseLink', () => {
  it('reads a YouTube link as a video with its id', () => {
    expect(parseLink('https://www.youtube.com/watch?v=ev4lsABC123')).toEqual({
      url: 'https://www.youtube.com/watch?v=ev4lsABC123',
      host: 'youtube.com',
      platform: 'youtube',
      type: 'video',
      videoId: 'ev4lsABC123',
    });
    expect(parseLink('https://youtu.be/ev4lsABC123?si=abc')).toMatchObject({ platform: 'youtube', type: 'video', videoId: 'ev4lsABC123', url: 'https://youtu.be/ev4lsABC123' });
    expect(parseLink('https://m.youtube.com/shorts/Sh0rt123456')).toMatchObject({ platform: 'youtube', type: 'video', videoId: 'Sh0rt123456' });
    expect(parseLink('https://www.youtube.com/live/L1ve1234567?feature=share')).toMatchObject({ videoId: 'L1ve1234567', url: 'https://www.youtube.com/live/L1ve1234567' });
  });

  it('reads an Instagram link as a reel and a TikTok link as a video', () => {
    expect(parseLink('https://www.instagram.com/reel/C8onigiri/?igsh=abc123')).toMatchObject({ platform: 'instagram', type: 'reel', videoId: 'C8onigiri', url: 'https://www.instagram.com/reel/C8onigiri/' });
    expect(parseLink('https://instagram.com/p/C7tokyoeats')).toMatchObject({ platform: 'instagram', type: 'reel', videoId: 'C7tokyoeats' });
    expect(parseLink('https://www.tiktok.com/@mobility.min/video/7391234567890123456?is_from_webapp=1')).toMatchObject({
      platform: 'tiktok',
      type: 'video',
      videoId: '7391234567890123456',
    });
    expect(parseLink('https://vm.tiktok.com/ZMabc123/')).toMatchObject({ platform: 'tiktok', type: 'video', videoId: null });
  });

  it('reads a shared AI chat as a chat', () => {
    expect(parseLink('https://chatgpt.com/share/6761-abcd')).toMatchObject({ platform: 'chatgpt', type: 'chat' });
    expect(parseLink('https://claude.ai/share/0b8f6a52')).toMatchObject({ platform: 'claude', type: 'chat' });
    expect(parseLink('https://gemini.google.com/share/abc')).toMatchObject({ platform: 'gemini', type: 'chat' });
    expect(parseLink('https://claude.ai/pricing')).toMatchObject({ platform: 'web', type: 'article' });
  });

  it('reads anything else as a web page', () => {
    expect(parseLink('https://learninglab.example/spaced-repetition')).toMatchObject({ platform: 'web', type: 'article', host: 'learninglab.example', videoId: null });
  });

  it('trims, adds https to a bare address and drops tracking and the fragment', () => {
    expect(parseLink('  youtube.com/watch?v=ev4lsABC123  ')?.url).toBe('https://youtube.com/watch?v=ev4lsABC123');
    expect(parseLink('https://example.com/a?utm_source=x&utm_medium=y&id=7&fbclid=z#part')?.url).toBe('https://example.com/a?id=7');
    expect(parseLink('HTTPS://Example.com/Path')?.url).toBe('https://example.com/Path');
  });

  it('refuses what is not a web link', () => {
    for (const text of ['', '   ', 'hello', 'buy eggs today', 'ftp://example.com/file', 'javascript:alert(1)', 'file:///etc/passwd', 'https://', 'https://user:pass@example.com/', 'two words.com now', 'http://localhost:3000', 'https://nodots']) {
      expect(parseLink(text), text).toBeNull();
    }
    expect(parseLink(`https://example.com/${'a'.repeat(2100)}`)).toBeNull();
  });
});

describe('findLink', () => {
  it('finds the first link inside shared text', () => {
    expect(findLink('Look at this https://www.tiktok.com/@a/video/123 so good')?.videoId).toBe('123');
    expect(findLink('Onigiri made to order.\nhttps://www.instagram.com/reel/C8onigiri/')?.platform).toBe('instagram');
    expect(findLink('nothing here')).toBeNull();
  });
});

describe('labels', () => {
  it('names a link by its address without the scheme', () => {
    expect(linkLabel('https://www.youtube.com/watch?v=ev4ls')).toBe('youtube.com/watch?v=ev4ls');
    expect(linkLabel('https://www.instagram.com/reel/C8onigiri/')).toBe('instagram.com/reel/C8onigiri');
    expect(linkLabel('https://learninglab.example/a/very/long/path/that/keeps/going/and/going', 28)).toBe('learninglab.example/a/very/…');
    expect(linkLabel('https://example.com/')).toBe('example.com');
  });

  it('names each platform', () => {
    expect(platformName('youtube')).toBe('YouTube');
    expect(platformName('instagram')).toBe('Instagram');
    expect(platformName('tiktok')).toBe('TikTok');
  });

  it('writes the source line with the platform and who posted it', () => {
    const at = '2026-12-12T15:00:00.000Z';
    const zone = 'America/New_York';
    expect(linkSourceLine({ type: 'reel', platform: 'instagram', author: 'tokyo.eats', capturedAt: at, timeZone: zone })).toBe('From an Instagram reel by @tokyo.eats, saved Dec 12');
    expect(linkSourceLine({ type: 'video', platform: 'youtube', author: 'Agent Lab', capturedAt: at, timeZone: zone })).toBe('From a YouTube video by Agent Lab, saved Dec 12');
    expect(linkSourceLine({ type: 'video', platform: 'tiktok', author: '@mobility.min', capturedAt: at, timeZone: zone })).toBe('From a TikTok by @mobility.min, saved Dec 12');
    expect(linkSourceLine({ type: 'reel', platform: 'instagram', author: null, capturedAt: at, timeZone: zone })).toBe('From an Instagram reel, saved Dec 12');
    expect(linkSourceLine({ type: 'article', platform: 'web', author: null, capturedAt: at, timeZone: zone })).toBe('From a web page, saved Dec 12');
    expect(linkSourceLine({ type: 'chat', platform: 'claude', author: null, capturedAt: at, timeZone: zone })).toBe('From an AI chat, saved Dec 12');
  });

  it('says so when a video was written from its caption alone', () => {
    expect(linkSourceLine({ type: 'reel', platform: 'instagram', author: 'tokyo.eats', capturedAt: '2026-12-12T15:00:00.000Z', timeZone: 'UTC', basis: 'caption' })).toBe(
      'From an Instagram reel by @tokyo.eats, written from its caption, saved Dec 12',
    );
  });
});

describe('clock', () => {
  it('reads and writes times in a video', () => {
    expect(clockSeconds('2:14')).toBe(134);
    expect(clockSeconds('0:08')).toBe(8);
    expect(clockSeconds('1:02:03')).toBe(3723);
    expect(clockSeconds('At 3:02')).toBe(182);
    expect(clockSeconds('soon')).toBeNull();
    expect(clockSeconds('99')).toBeNull();
    expect(clockLabel(134)).toBe('2:14');
    expect(clockLabel(8.6)).toBe('0:08');
    expect(clockLabel(3723)).toBe('1:02:03');
    expect(clockLabel(0)).toBe('0:00');
  });
});

describe('timed text', () => {
  const segments = [
    { t: 0, text: 'Welcome back.' },
    { t: 42, text: 'The harness is the loop around the model.' },
    { t: 3723, text: 'That is the whole talk.' },
  ];

  it('writes a transcript one timed line at a time and reads it back', () => {
    const text = formatTimedText(segments);
    expect(text).toBe('[0:00] Welcome back.\n[0:42] The harness is the loop around the model.\n[1:02:03] That is the whole talk.');
    expect(parseTimedText(text)).toEqual(segments);
  });

  it('ignores the lines before the transcript and joins wrapped lines', () => {
    const text = 'Title: What an agent harness does\nBy: Agent Lab\n\nTranscript:\n[0:05] First line\ncontinues here.\n[0:20] Second.';
    expect(parseTimedText(text)).toEqual([
      { t: 5, text: 'First line continues here.' },
      { t: 20, text: 'Second.' },
    ]);
    expect(parseTimedText('A note with no times at all.')).toEqual([]);
  });
});

describe('the text kept for a link', () => {
  const media: ResolvedLink = {
    title: 'Six counters worth the wait',
    author: 'tokyo.eats',
    description: 'Six counters.\nSave this for your trip.',
    duration_seconds: 34,
    thumbnail_url: null,
    segments: [{ t: 8, text: 'Sushi Nami in Yurakucho.' }],
    text: null,
    basis: 'transcript',
    credits: 2,
  };

  it('writes what it is, then the words, then the transcript, and reads them back', () => {
    const raw = linkRawText(media);
    expect(raw).toBe('Title: Six counters worth the wait\nBy: tokyo.eats\nCaption: Six counters. Save this for your trip.\n\nTranscript:\n[0:08] Sushi Nami in Yurakucho.');
    expect(readLinkRawText(raw)).toEqual({ title: media.title, author: 'tokyo.eats', description: 'Six counters. Save this for your trip.', text: null, segments: media.segments, basis: 'transcript' });
  });

  it('marks a description of what a video shows, and tells a page from a caption', () => {
    const shown = linkRawText({ ...media, text: 'A hand shapes rice.\nOn screen text: Onigiri Tomo', basis: 'analysis' });
    expect(shown).toContain('Shown in the video:\nA hand shapes rice.');
    expect(readLinkRawText(shown)).toMatchObject({ text: 'A hand shapes rice.\nOn screen text: Onigiri Tomo', basis: 'analysis', segments: media.segments });
    const page = linkRawText({ ...media, author: null, description: null, segments: null, text: 'First paragraph.\n\nSecond paragraph.', basis: 'page' });
    expect(readLinkRawText(page)).toMatchObject({ title: media.title, author: null, text: 'First paragraph.\n\nSecond paragraph.', basis: 'page', segments: null });
    expect(readLinkRawText(linkRawText({ ...media, segments: null, basis: 'caption' })).basis).toBe('caption');
    expect(readLinkRawText('Title: Only a title')).toMatchObject({ title: 'Only a title', text: null, basis: 'caption' });
  });
});
