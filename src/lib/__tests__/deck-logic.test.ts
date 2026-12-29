import { describe, expect, it } from 'vitest';

import {
  BUBBLE,
  bubbleLeft,
  centredOffset,
  coastVelocity,
  countLabel,
  deckSubLine,
  fitBox,
  fullBox,
  jumpAnimates,
  maxTravel,
  noteRuns,
  offsetAt,
  pageAt,
  pagerLength,
  picturesToSign,
  SCRUB_AFTER,
  shownSlide,
  slideAt,
  slideRatio,
  snapTravel,
  STRIP,
  stripContentWidth,
  stripMaxOffset,
  stripOf,
  stripTravel,
  stripWindow,
  thumbChunks,
  thumbX,
  travelFromDrag,
} from '@/lib/deck-logic';

// The boards: a 393 pt screen, the strip 12 pt in from each side, sixty slides.
const HEIGHT = 852;
const strip = stripOf(369, 60);
const text = (runs: { text: string }[]) => runs.map((run) => run.text).join('');

describe('the page the pager is on', () => {
  it('has the Summary before the first slide and the footer after the last', () => {
    expect(pagerLength(60)).toBe(62);
  });

  it('is read from how far the pager has scrolled', () => {
    expect(pageAt(0, HEIGHT, 60)).toBe(0);
    expect(pageAt(8 * HEIGHT, HEIGHT, 60)).toBe(8);
    expect(pageAt(60 * HEIGHT, HEIGHT, 60)).toBe(60);
  });

  it('changes halfway between two pages', () => {
    expect(pageAt(7.49 * HEIGHT, HEIGHT, 60)).toBe(7);
    expect(pageAt(7.5 * HEIGHT, HEIGHT, 60)).toBe(8);
  });

  it('stays inside the deck while the pager bounces at either end', () => {
    expect(pageAt(-120, HEIGHT, 60)).toBe(0);
    expect(pageAt(61 * HEIGHT, HEIGHT, 60)).toBe(61);
    expect(pageAt(64 * HEIGHT, HEIGHT, 60)).toBe(61);
  });

  it('is the Summary until the page has been measured', () => {
    expect(pageAt(900, 0, 60)).toBe(0);
  });

  it('shows the last slide in the strip and the count while the footer is on screen', () => {
    expect(shownSlide(0, 60)).toBe(0);
    expect(shownSlide(8, 60)).toBe(8);
    expect(shownSlide(61, 60)).toBe(60);
  });
});

describe('the count pill', () => {
  it('says which slide of how many', () => {
    expect(countLabel(8, 60)).toBe('8 of 60');
    expect(countLabel(1, 60)).toBe('1 of 60');
  });

  it('is not shown on the Summary', () => {
    expect(countLabel(0, 60)).toBeNull();
  });

  it('keeps the last slide on the footer', () => {
    expect(countLabel(61, 60)).toBe('60 of 60');
  });
});

describe('the line under the title', () => {
  it('counts the slides and says when the deck was saved', () => {
    expect(deckSubLine(60, '2026-12-14T15:00:00Z', 'UTC')).toBe('60 slides · saved Dec 14');
  });

  it('uses the day where the person is', () => {
    expect(deckSubLine(60, '2026-12-15T03:00:00Z', 'America/Chicago')).toBe('60 slides · saved Dec 14');
  });

  it('does not say "1 slides"', () => {
    expect(deckSubLine(1, '2026-12-14T15:00:00Z', 'UTC')).toBe('1 slide · saved Dec 14');
  });
});

describe('a jump to another page', () => {
  it('glides to the next or the previous page', () => {
    expect(jumpAnimates(7, 8, false)).toBe(true);
    expect(jumpAnimates(8, 7, false)).toBe(true);
  });

  it('lands at once on a page further away, so the pages between are not drawn', () => {
    expect(jumpAnimates(2, 30, false)).toBe(false);
    expect(jumpAnimates(8, 8, false)).toBe(false);
  });

  it('never animates with Reduce Motion', () => {
    expect(jumpAnimates(7, 8, true)).toBe(false);
  });
});

describe('the thumbnail strip', () => {
  it('is drawn with the numbers on the board', () => {
    expect(STRIP).toMatchObject({ thumb: 46, thumbHeight: 30, gap: 4, pad: 8, height: 56 });
  });

  it('places each thumbnail 50 pt after the one before', () => {
    expect(thumbX(1)).toBe(8);
    expect(thumbX(2)).toBe(58);
    expect(thumbX(60)).toBe(2958);
  });

  it('is as long as its thumbnails and can scroll to its end', () => {
    expect(stripContentWidth(strip)).toBe(3012);
    expect(stripMaxOffset(strip)).toBe(2643);
  });

  it('does not scroll when every thumbnail fits', () => {
    const few = stripOf(369, 5);
    expect(stripMaxOffset(few)).toBe(0);
    expect(centredOffset(3, few)).toBe(0);
  });

  it('centres the current thumbnail', () => {
    // Thumbnail 30 starts at 1458 and is 46 wide: its middle, 1481, sits at the middle of the strip, 184.5.
    expect(centredOffset(30, strip)).toBe(1297);
  });

  it('stops at its ends, so the first and last thumbnails stay against the edge', () => {
    expect(centredOffset(1, strip)).toBe(0);
    expect(centredOffset(3, strip)).toBe(0);
    expect(centredOffset(60, strip)).toBe(2643);
    expect(centredOffset(58, strip)).toBe(2643);
  });

  it('rests on the first thumbnail while the Summary is open', () => {
    expect(centredOffset(0, strip)).toBe(0);
  });

  it('mounts only the thumbnails near the current one', () => {
    expect(stripWindow(30, 60, 10)).toEqual({ from: 20, to: 40 });
    expect(stripWindow(0, 60, 10)).toEqual({ from: 1, to: 11 });
    expect(stripWindow(58, 60, 10)).toEqual({ from: 48, to: 60 });
    expect(stripWindow(2, 4, 10)).toEqual({ from: 1, to: 4 });
    // Fourteen on each side unless told otherwise: the strip shows about seven, and a coast runs ahead of what is mounted.
    expect(stripWindow(30, 60)).toEqual({ from: 16, to: 44 });
  });
});

describe('scrubbing along the strip', () => {
  it('measures how far along the strip a slide is, 50 pt a slide', () => {
    expect(stripTravel(1)).toBe(0);
    expect(stripTravel(8)).toBe(350);
    expect(stripTravel(60)).toBe(2950);
    expect(maxTravel(strip)).toBe(2950);
    expect(maxTravel(stripOf(369, 1))).toBe(0);
  });

  it('becomes a scrub after 6 pt, as on the board; a shorter touch is a tap', () => {
    expect(SCRUB_AFTER).toBe(6);
    expect(slideAt(travelFromDrag(stripTravel(8), -5, strip), strip)).toBe(8);
    expect(slideAt(travelFromDrag(stripTravel(8), 5, strip), strip)).toBe(8);
  });

  it('goes to later slides when the strip is dragged to the left, one for every 50 pt', () => {
    expect(slideAt(travelFromDrag(stripTravel(8), -40, strip), strip)).toBe(9);
    expect(slideAt(travelFromDrag(stripTravel(8), -100, strip), strip)).toBe(10);
    expect(slideAt(travelFromDrag(stripTravel(8), -1010, strip), strip)).toBe(28);
  });

  it('goes to earlier slides when it is dragged to the right', () => {
    expect(slideAt(travelFromDrag(stripTravel(8), 60, strip), strip)).toBe(7);
    expect(slideAt(travelFromDrag(stripTravel(8), 210, strip), strip)).toBe(4);
  });

  it('stops at the first slide and the last, however far the finger goes', () => {
    expect(travelFromDrag(stripTravel(2), 500, strip)).toBe(0);
    expect(slideAt(travelFromDrag(stripTravel(2), 500, strip), strip)).toBe(1);
    expect(travelFromDrag(stripTravel(59), -500, strip)).toBe(2950);
    expect(slideAt(travelFromDrag(stripTravel(59), -500, strip), strip)).toBe(60);
    expect(slideAt(-80, strip)).toBe(1);
    expect(slideAt(9000, strip)).toBe(60);
  });

  it('picks up from where a coast was caught, between two slides', () => {
    expect(slideAt(travelFromDrag(463, -30, strip), strip)).toBe(11);
  });

  it('keeps the strip under the finger: the slide the finger has reached stays in the middle', () => {
    // Slide 30 is 1450 pt along; its thumbnail's middle, 1481, sits at the middle of the strip, 184.5.
    expect(offsetAt(stripTravel(30), strip)).toBe(1296.5);
    expect(offsetAt(stripTravel(30) + 25, strip)).toBe(1321.5);
    expect(centredOffset(30, strip)).toBe(Math.round(offsetAt(stripTravel(30), strip)));
  });

  it('holds the strip still at its ends while the slide still changes', () => {
    expect(offsetAt(stripTravel(1), strip)).toBe(0);
    expect(offsetAt(stripTravel(4), strip)).toBe(0);
    expect(offsetAt(stripTravel(5), strip)).toBe(46.5);
    expect(offsetAt(stripTravel(57), strip)).toBe(2643);
    expect(offsetAt(stripTravel(60), strip)).toBe(2643);
  });

  it('comes to rest on a whole slide', () => {
    expect(snapTravel(463, strip)).toBe(450);
    expect(snapTravel(480, strip)).toBe(500);
    expect(snapTravel(-20, strip)).toBe(0);
    expect(snapTravel(4000, strip)).toBe(2950);
  });

  it('coasts on when the finger lifts while moving, the way the finger was going', () => {
    expect(coastVelocity(-1000, false)).toBe(1000);
    expect(coastVelocity(800, false)).toBe(-800);
  });

  it('does not coast after a slow release, and never faster than the pager can follow', () => {
    expect(coastVelocity(-120, false)).toBe(0);
    expect(coastVelocity(0, false)).toBe(0);
    expect(coastVelocity(-9000, false)).toBe(2400);
    expect(coastVelocity(9000, false)).toBe(-2400);
  });

  it('does not coast with Reduce Motion', () => {
    expect(coastVelocity(-1000, true)).toBe(0);
  });

  it('shows the preview in one place: centred over the strip, above the count', () => {
    expect(BUBBLE).toEqual({ width: 168, bottom: 196 });
    expect(bubbleLeft(393)).toBe(112);
    expect(bubbleLeft(430)).toBe(131);
  });
});

describe('the terms in a note', () => {
  it('leaves a note with no terms as it is', () => {
    expect(noteRuns('Bigger islands hold more species.', [])).toEqual([{ text: 'Bigger islands hold more species.', bold: false }]);
    expect(noteRuns('Bigger islands hold more species.', undefined)).toEqual([{ text: 'Bigger islands hold more species.', bold: false }]);
  });

  it('marks a term where the note uses it', () => {
    expect(noteRuns('Islands are natural experiments: clear edges.', ['natural experiments'])).toEqual([
      { text: 'Islands are ', bold: false },
      { text: 'natural experiments', bold: true },
      { text: ': clear edges.', bold: false },
    ]);
  });

  it('makes no empty run when the note starts or ends with a term', () => {
    expect(noteRuns('Oceanic islands rise from the sea floor.', ['Oceanic islands'])).toEqual([
      { text: 'Oceanic islands', bold: true },
      { text: ' rise from the sea floor.', bold: false },
    ]);
    expect(noteRuns('This is defaunation', ['defaunation'])).toEqual([
      { text: 'This is ', bold: false },
      { text: 'defaunation', bold: true },
    ]);
    expect(noteRuns('Turnover', ['Turnover'])).toEqual([{ text: 'Turnover', bold: true }]);
  });

  it('matches whatever the capitals, and keeps the note’s own', () => {
    expect(noteRuns('Turnover is the replacement of species.', ['turnover'])[0]).toEqual({ text: 'Turnover', bold: true });
  });

  it('marks a term once, where it first appears, as the design does', () => {
    const runs = noteRuns('The rescue effect saves it. The rescue effect means distance matters.', ['rescue effect']);
    expect(runs.filter((run) => run.bold)).toEqual([{ text: 'rescue effect', bold: true }]);
    expect(runs[0]).toEqual({ text: 'The ', bold: false });
  });

  it('prefers the term as a word of its own to the same letters inside another word', () => {
    const runs = noteRuns('The size of z decides it.', ['z']);
    expect(runs).toEqual([
      { text: 'The size of ', bold: false },
      { text: 'z', bold: true },
      { text: ' decides it.', bold: false },
    ]);
  });

  it('still marks a term that only appears inside a longer word', () => {
    expect(noteRuns('More niches means more species.', ['niche']).find((run) => run.bold)).toEqual({ text: 'niche', bold: true });
  });

  it('marks several terms, in the order they appear', () => {
    const runs = noteRuns('In a nested system the matrix matters.', ['matrix', 'nested']);
    expect(runs.filter((run) => run.bold).map((run) => run.text)).toEqual(['nested', 'matrix']);
    expect(text(runs)).toBe('In a nested system the matrix matters.');
  });

  it('lets the longer of two overlapping terms win, and does not mark the shorter one elsewhere', () => {
    const runs = noteRuns('The species–area relationship. S is species.', ['species', 'species–area relationship']);
    expect(runs.filter((run) => run.bold)).toEqual([{ text: 'species–area relationship', bold: true }]);
    expect(text(runs)).toBe('The species–area relationship. S is species.');
  });

  it('ignores a term the note does not use, an empty one and a repeated one', () => {
    const note = 'Small islands hold small populations.';
    expect(noteRuns(note, ['equilibrium', '', '   '])).toEqual([{ text: note, bold: false }]);
    expect(noteRuns(note, ['populations', 'Populations']).filter((run) => run.bold)).toHaveLength(1);
  });

  it('reads a term with symbols in it as plain letters', () => {
    const runs = noteRuns('The rule S = cA^z (on islands) holds.', ['S = cA^z', '(on islands)']);
    expect(runs.filter((run) => run.bold).map((run) => run.text)).toEqual(['S = cA^z', '(on islands)']);
  });

  it('has nothing to show for an empty note', () => {
    expect(noteRuns('', ['z'])).toEqual([]);
  });
});

describe('the pictures asked for', () => {
  it('are the current slide and the ones beside it', () => {
    expect(picturesToSign(8, 60)).toEqual([7, 8, 9]);
  });

  it('stop at the first and the last slide', () => {
    expect(picturesToSign(1, 60)).toEqual([1, 2]);
    expect(picturesToSign(60, 60)).toEqual([59, 60]);
  });

  it('are the first slide from the Summary and the last from the footer', () => {
    expect(picturesToSign(0, 60)).toEqual([1]);
    expect(picturesToSign(61, 60)).toEqual([60]);
  });

  it('can reach further', () => {
    expect(picturesToSign(8, 60, 2)).toEqual([6, 7, 8, 9, 10]);
  });

  it('are none for a deck with no slides', () => {
    expect(picturesToSign(0, 0)).toEqual([]);
  });

  it('are signed twenty thumbnails at a time, only for the part of the strip in view', () => {
    expect(thumbChunks({ from: 1, to: 11 }, 60)).toEqual([{ from: 1, to: 20 }]);
    expect(thumbChunks({ from: 15, to: 35 }, 60)).toEqual([
      { from: 1, to: 20 },
      { from: 21, to: 40 },
    ]);
    expect(thumbChunks({ from: 48, to: 60 }, 60)).toEqual([{ from: 41, to: 60 }]);
    expect(thumbChunks({ from: 41, to: 47 }, 47)).toEqual([{ from: 41, to: 47 }]);
  });
});

describe('the room a slide takes before its picture arrives', () => {
  it('follows the picture’s own shape', () => {
    expect(slideRatio({ width: 1600, height: 900 })).toBeCloseTo(16 / 9);
    expect(slideRatio({ width: 1600, height: 1200 })).toBeCloseTo(4 / 3);
  });

  it('is the board’s 16 by 10 when the size is not known', () => {
    expect(slideRatio({})).toBe(1.6);
    expect(slideRatio({ width: 1600 })).toBe(1.6);
    expect(slideRatio({ width: 0, height: 900 })).toBe(1.6);
  });

  it('fills the width of the page', () => {
    expect(fitBox(1.6, 361, 400)).toEqual({ width: 361, height: 226 });
  });

  it('is made narrower when an upright page would be too tall', () => {
    expect(fitBox(0.75, 361, 300)).toEqual({ width: 225, height: 300 });
  });

  it('is nothing in no room', () => {
    expect(fitBox(1.6, 0, 300)).toEqual({ width: 0, height: 0 });
  });
});

describe('a slide full screen', () => {
  it('is turned on its side when it is wide, and runs 620 pt down the board’s screen', () => {
    expect(fullBox(1.6, 393, 852, 116)).toEqual({ width: 620, height: 388, turned: true });
  });

  it('is narrowed to the screen when it is very wide', () => {
    expect(fullBox(2.4, 393, 852, 116)).toEqual({ width: 620, height: 258, turned: true });
    expect(fullBox(4 / 3, 393, 852, 116)).toEqual({ width: 524, height: 393, turned: true });
  });

  it('stays upright when it is an upright or a square page', () => {
    expect(fullBox(0.75, 393, 852, 116)).toEqual({ width: 393, height: 524, turned: false });
    expect(fullBox(1, 393, 852, 116)).toEqual({ width: 393, height: 393, turned: false });
  });
});
