// GENERATED from packages/shared/src/fake-deck.ts by scripts/sync-shared.mjs. Do not edit: change the source and run `npm run sync:shared`.
// The stand-in lecture: sixty slides on island biogeography, following the design's own deck
// (its forty-two slides, and eighteen more in the same voice, so the fixture is the sixty pages
// the PRD's acceptance asks for). Three things are made from this one list: the fixture PDF
// (scripts/make-m8-fixtures.mjs), what the stand-in model says about it, and the seeded deck.
// This file imports nothing, so a plain Node script can read it.

/** [the slide's title, the sentence under it, which figure it draws (0 none, 1 curves, 2 points, 3 islands, 4 a table), the term it defines] */
export type FakeSlide = [title: string, body: string, figure: number, term: string | null];

export const FAKE_LECTURE = {
  title: 'Lecture 14: Island biogeography',
  kicker: 'Lecture 14',
  dek: 'Sixty slides, with notes on each one.',
  points: [
    'The number of species on an island is a balance between arrivals and losses.',
    'Near islands gain species faster; large islands lose them more slowly.',
    'Species number rises with area as S = cA^z, with z near 0.25 on islands.',
    'Habitat fragments behave like islands, which is why this matters for reserves.',
  ],
  actionables: ['Redraw the equilibrium diagram from memory', 'Work one species–area problem with z = 0.25', 'Read the mangrove experiment before Thursday'],
  blocks: [
    ['p', 'Sixty slides on why islands hold the number of species they do. The whole lecture hangs on two curves and one equation, and everything after slide 20 is an application of them.'],
    ['h', 'The two curves'],
    ['p', 'Immigration falls as an island fills up; extinction rises. Where they cross is the equilibrium number of species. Distance from the mainland moves the first curve, island size moves the second.'],
    ['q', 'The species change. The number does not.', 'Slide 16'],
    ['h', 'Why it matters off islands'],
    ['p', 'A forest fragment in farmland behaves like an island. That is the bridge to reserve design, which Lecture 15 picks up.'],
  ] as ([type: 'p' | 'h', text: string] | [type: 'q', text: string, attribution: string])[],
  slides: [
    ['Island biogeography', 'The title slide. The lecture asks one question: why does an island hold the number of species it does?', 1, null],
    ['Why islands?', 'Islands are natural experiments: clear edges, many replicates, and histories we can often date.', 0, 'natural experiments'],
    ['Three kinds of island', 'Oceanic islands rise from the sea floor and start empty. Continental islands were once connected. Habitat islands are patches on land.', 3, 'Oceanic islands'],
    ['Counting species', 'Species richness is a simple count. It ignores how common each species is, which the lecture comes back to on slide 27.', 4, 'Species richness'],
    ['The species–area pattern', 'Bigger islands hold more species. Plotted on log axes the points fall close to a straight line.', 2, null],
    ['S = cA^z', 'The species–area relationship. S is species, A is area, c is a constant for the group and z is the slope.', 0, 'species–area relationship'],
    ['What z tells you', 'On true islands z sits between 0.20 and 0.35. On patches of mainland it is lower, about 0.12 to 0.18, because species leak in from next door.', 2, 'z'],
    ['A worked example', 'With z = 0.25, losing 90 percent of the area leaves about 56 percent of the species. She will set a version of this problem.', 4, null],
    ['Area is not the cause', 'Area stands in for other things: more habitats, bigger populations, a larger target. Slides 10 to 12 separate them.', 0, null],
    ['Habitat diversity', 'Large islands have mountains, streams and more kinds of forest. More niches means more species can coexist.', 3, 'niches'],
    ['Population size', 'Small islands hold small populations, and small populations wink out by bad luck alone.', 2, null],
    ['The target effect', 'A wide island is simply hit by more drifting seeds and lost birds. This is the target effect.', 3, 'target effect'],
    ['Enter MacArthur and Wilson', 'In 1967 they proposed that species number is a balance, not a fixed property of the island.', 0, null],
    ['The immigration curve', 'The rate of new species arriving falls as the island fills, because fewer of the mainland pool are still new.', 1, null],
    ['The extinction curve', 'The rate of loss rises with species number: more species to lose, and each has a smaller population.', 1, null],
    ['Equilibrium', 'Where the curves cross is the equilibrium number, written S-hat. The species change. The number does not.', 1, 'equilibrium number'],
    ['Turnover', 'Turnover is the replacement of species at equilibrium. It is the theory’s boldest prediction and the hardest to measure.', 4, 'Turnover'],
    ['The distance effect', 'Far islands have a lower immigration curve, so they settle at fewer species.', 1, null],
    ['The area effect', 'Small islands have a higher extinction curve, so they also settle at fewer species.', 1, null],
    ['Four islands, one diagram', 'Near and large is richest; far and small is poorest. Draw this one from memory before the exam.', 1, null],
    ['Testing the theory', 'A good theory makes risky predictions. The next six slides are attempts to break it.', 0, null],
    ['The mangrove experiment', 'Simberloff and Wilson fumigated tiny mangrove islands in Florida and watched insects return. This is defaunation.', 3, 'defaunation'],
    ['What came back', 'Within a year each island was back near its old count, with a different list of species.', 2, null],
    ['Krakatau', 'The 1883 eruption sterilized the island. Plants and birds have been counted on it ever since.', 2, null],
    ['The rescue effect', 'Arrivals of a species already present can save it from dying out. The rescue effect means distance changes extinction too.', 1, 'rescue effect'],
    ['When the curves are not smooth', 'Real curves are concave, because good colonizers arrive first and weak competitors go first.', 4, null],
    ['Beyond counting', 'Two islands with twenty species each can share all of them or none. Richness hides composition.', 0, 'composition'],
    ['Nestedness', 'In a nested system the species on poor islands are a subset of those on rich ones.', 3, 'nested'],
    ['Why nestedness matters', 'If lists are nested, small islands add nothing new. Hold on to this for the reserve debate.', 3, null],
    ['Habitat islands', 'Mountaintops, lakes, and forest fragments in farmland all behave like islands for the species confined to them.', 3, null],
    ['The matrix', 'The land between patches is called the matrix. Unlike the sea, some species can cross or even live in it.', 0, 'matrix'],
    ['Relaxation', 'A newly isolated patch holds more species than it can keep. The slow loss that follows is relaxation.', 2, 'relaxation'],
    ['Extinction debt', 'The species still present but already doomed are the extinction debt. It can take a century to pay.', 2, 'extinction debt'],
    ['Land-bridge islands', 'Islands cut off by rising seas have lost species in order of body size and range needs.', 2, null],
    ['Edge effects', 'The outer band of a fragment is hotter, drier and windier. Small fragments are all edge.', 3, null],
    ['Corridors', 'A strip of habitat linking two patches raises immigration. Evidence that it works is mixed.', 3, null],
    ['Stepping stones', 'Small patches between large ones can act as stepping stones for species that fly or drift.', 3, 'stepping stones'],
    ['What the theory leaves out', 'It treats all species as identical and ignores evolution on the island itself.', 0, null],
    ['Speciation on islands', 'On large, far islands new species form faster than they arrive. Hawaii is the standard example.', 4, null],
    ['A general theory?', 'Later work adds island age and speciation to the two original curves.', 0, null],
    ['The small-island effect', 'Below a certain size, area stops predicting species number. Storms and chance decide instead. This is the small-island effect.', 2, 'small-island effect'],
    ['Measuring isolation', 'Distance to the mainland is the usual measure, but the nearest large island often predicts better.', 3, null],
    ['Dispersal ability', 'Birds and ferns cross water easily; frogs and large mammals rarely do. Dispersal ability sets how far is far.', 4, 'Dispersal ability'],
    ['Rafting and wind', 'Lizards arrive on floating vegetation, spiders on silk threads in the wind. Rare events matter over thousands of years.', 3, null],
    ['Supertramps', 'Diamond’s supertramps are species that reach every island early and lose out once others arrive.', 0, 'supertramps'],
    ['Assembly rules', 'Some pairs of species never share an island. Diamond called the patterns assembly rules; the statistics are still argued over.', 4, 'assembly rules'],
    ['Island age', 'A volcanic island grows, erodes and sinks. Its species number rises and falls with it over millions of years.', 1, null],
    ['Adaptive radiation', 'One arrival can become many species. Darwin’s finches and the Hawaiian honeycreepers are each an adaptive radiation.', 3, 'adaptive radiation'],
    ['Endemism', 'A species found nowhere else is endemic. Remote islands have few species but a high share of endemics.', 4, 'endemic'],
    ['Giants and dwarfs', 'Small animals tend to grow and large ones shrink on islands. This is the island rule.', 2, 'island rule'],
    ['Losing flight', 'With no predators, birds and insects on islands often lose the ability to fly.', 0, null],
    ['Why island species are fragile', 'Small ranges, small populations and no history with predators. Most recorded extinctions since 1500 were on islands.', 4, null],
    ['Invasive species', 'Rats, cats and goats arrive with people. An invasive species can undo the balance the theory describes.', 3, 'invasive species'],
    ['People as a dispersal route', 'Ships and planes raise the immigration curve for every island at once.', 1, null],
    ['Sky islands', 'Mountaintops in a desert hold forests cut off since the last ice age. They are called sky islands.', 3, 'sky islands'],
    ['Lakes as islands', 'For fish, a lake is an island of water in a sea of land. The same curves apply.', 3, null],
    ['What the data say', 'Across hundreds of studies, area explains about half of the variation in species number. Isolation explains less.', 2, null],
    ['Three numbers to remember', 'z near 0.25 on islands, about 0.15 on mainland patches, and 56 percent of the species left after losing 90 percent of the area.', 4, null],
    ['Summary', 'Two curves, one equilibrium, and the species–area equation. Everything else is an application.', 4, null],
    ['Next time: reserve design', 'One large reserve or several small ones? Lecture 15 applies today’s diagram to that question.', 0, null],
  ] as FakeSlide[],
};

/** The slide with this title, when the lecture has one. */
export const fakeSlide = (title: string): FakeSlide | undefined => FAKE_LECTURE.slides.find((slide) => slide[0] === title.trim());

/**
 * The slides of the lecture the stand-in "hears" in every recording (`fakeTranscript`): M14's
 * fixture deck, `fixtures/m14/table-of-answers-slides.pdf`. Each title is a phrase of that
 * lecture, so the stand-in can say when the slide came up; "Office hours" is never said, so a
 * local run also has a slide with nothing said on it. [the title, the sentence under it]
 */
export const FAKE_TABLE_SLIDES: readonly (readonly [title: string, body: string])[] = [
  ['A table of answers', 'Filled one row at a time.'],
  ['The order matters', 'A cell may only use cells that are already filled.'],
  ['Office hours', 'Thursdays at four, in room 2.14.'],
  ['The cost is the number of cells', 'Times the work done in each one.'],
  ['The answer sits in the last cell', 'The path back to the start explains it.'],
];
