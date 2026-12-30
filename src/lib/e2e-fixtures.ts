import { Asset } from 'expo-asset';

// Stored pictures (and one sound) for automated screen tests. A simulator has no camera, and a test cannot drive the
// system's photo and file pickers, so test builds feed these through the same capture code instead.
// The condition is written out here (not imported) so other builds leave the files out of the bundle.
const FILES =
  process.env.EXPO_PUBLIC_E2E === '1'
    ? {
        grocery: [{ module: require('../../fixtures/m1/groceries.png') as number, name: 'groceries.png' }],
        six: [
          { module: require('../../fixtures/m1/batch-1-trivia.png') as number, name: 'batch-1-trivia.png' },
          { module: require('../../fixtures/m1/batch-2-board-games.png') as number, name: 'batch-2-board-games.png' },
          { module: require('../../fixtures/m1/batch-3-karaoke.png') as number, name: 'batch-3-karaoke.png' },
          { module: require('../../fixtures/m1/batch-4-movies.png') as number, name: 'batch-4-movies.png' },
          { module: require('../../fixtures/m1/batch-5-problem-set.png') as number, name: 'batch-5-problem-set.png' },
          { module: require('../../fixtures/m1/batch-6-office-hours.png') as number, name: 'batch-6-office-hours.png' },
        ],
        // Two pictures picked together, for photos saved as one (M13).
        pair: [
          { module: require('../../fixtures/m1/groceries.png') as number, name: 'groceries.png' },
          { module: require('../../fixtures/m1/batch-1-trivia.png') as number, name: 'batch-1-trivia.png' },
        ],
        pdf: [{ module: require('../../fixtures/m1/lecture-14.pdf') as number, name: 'lecture-14.pdf' }],
        // Sixty lecture slides: the PDF that becomes a deck (PRD 7.4).
        slides: [{ module: require('../../fixtures/m8/lecture-14-island-biogeography.pdf') as number, name: 'Lecture 14 - Island biogeography.pdf' }],
        // Five slides whose titles the stand-in lecture says: a recording with these attached has slides with times (M14).
        table: [{ module: require('../../fixtures/m14/table-of-answers-slides.pdf') as number, name: 'A table of answers - slides.pdf' }],
        frame: [{ module: require('../../fixtures/m1/photo.jpg') as number, name: 'photo.jpg' }],
        flyer: [{ module: require('../../fixtures/m2/flyer.jpg') as number, name: 'flyer.jpg' }],
        // What the stand-in microphone writes for every segment of a recording.
        segment: [{ module: require('../../fixtures/m6/segment.m4a') as number, name: 'segment.m4a' }],
      }
    : null;

export type FixtureSet = 'grocery' | 'six' | 'pair' | 'pdf' | 'slides' | 'table' | 'frame' | 'flyer' | 'segment';

/** The stored files of one set, as local files. Empty outside test builds. */
export async function fixtureFiles(set: FixtureSet): Promise<{ uri: string; name: string }[]> {
  if (!FILES) return [];
  return Promise.all(
    FILES[set].map(async ({ module, name }) => {
      const asset = await Asset.fromModule(module).downloadAsync();
      return { uri: asset.localUri ?? asset.uri, name };
    }),
  );
}
