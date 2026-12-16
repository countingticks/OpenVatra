// The pixel art of the gadgets: one letter per pixel (an `Ink`), '.' is empty. Like the mascot's frames, as rows.
import type { Ink } from './effects'

export type GearName = 'chute' | 'balloon' | 'basket' | 'rocket' | 'board' | 'plane' | 'match'

export interface Picture {
  width: number
  height: number
  /** Row by row; null is empty. */
  pixels: readonly (Ink | null)[]
}

const rows: Record<GearName, readonly string[]> = {
  chute: [
    '..........................',
    '.......RRRRRRRRRRRR.......',
    '.....RRWWEEEEWWWWWERR.....',
    '...RRWWWWEEEEWWWWWEEERR...',
    '..REWWWWWEEEEWWWWWEEEEWR..',
    '.REEWWWWWEEEEWWWWWEEEEWWR.',
    '.REEWWWWWEEEEWWWWWEEEEWWR.',
    'REREWWWRWEEERWWWWREEEERWWR',
    'RR.RRRR.RRRR.RRRR.RRRR.RRR',
    '.g.......g......g.......g.',
    '..g......g......g......g..',
    '...g......g....g......g...',
    '....g.....g....g.....g....',
    '......g...g....g...g......',
    '.......g...g..g...g.......',
    '........g..g..g..g........',
    '.........g.g..g.g.........',
    '..........g.gg.g..........',
    '...........gggg...........',
    '.............g............'
  ],
  balloon: [
    '.........RRRRRR.........',
    '.......RRWWOOWWRR.......',
    '.....RREWWWOOWWWERR.....',
    '....REEWWWOOOOWWWEER....',
    '...REEEWWWOOOOWWWEEER...',
    '..REEEWWWWOOOOWWWWEEER..',
    '..REEEWWWWOOOOWWWWEEER..',
    '.REEEWWWWWOOOOWWWWWEEER.',
    '.REEEWWWWWOOOOWWWWWEEER.',
    'REEEEWWWWWOOOOWWWWWEEEER',
    'REEEEWWWWWOOOOWWWWWEEEER',
    'REEEEWWWWWOOOOWWWWWEEEER',
    'REEEEWWWWWOOOOWWWWWEEEER',
    'REEEEWWWWWOOOOWWWWWEEEER',
    '.REEEEWWWWOOOOWWWWEEEER.',
    '..REEEWWWWOOOOWWWWEEER..',
    '...REEEWWWOOOOWWWEEER...',
    '....REEWWWOOOOWWWEER....',
    '.....REEWWWOOWWWEER.....',
    '......REWWWOOWWWER......',
    '.......REWWOOWWER.......',
    '........RRRRRRRR........',
    '........g......g........',
    '........g......g........',
    '........g......g........',
    '.......g........g.......',
    '.......g........g.......',
    '.......g........g.......',
    '.......g........g.......',
    '......g..........g......',
    '......g..........g......',
    '......g..........g......',
    '......g..........g......',
    '.....g............g.....',
    '.....g............g.....',
    '.....g............g.....'
  ],
  basket: ['nnnnnnnnnnnnnn', 'mnmnmnmnmnmnmn', 'nmnmnmnmnmnmnm', 'mnmnmnmnmnmnmn', '.mnmnmnmnmnmn.'],
  rocket: [
    '.....d.....',
    '.....d.....',
    '....dEd....',
    '...dEEEd...',
    '..dEEEEEd..',
    '.dpppppppd.',
    '.dppdddppd.',
    '.dpddbddpd.',
    '.dpdbbbdpd.',
    '.dpddbddpd.',
    '.dppdddppd.',
    '.dpppppppd.',
    'EdpppppppdE',
    'EdEEEEEEEdE',
    'EdpppppppdE',
    'EdpppppppdE',
    'EdddddddddE',
    'E..kkkkk..E',
    '...kkkkk...',
    '...........'
  ],
  board: ['E................E', '.EEEEEEEEEEEEEEEE.', '...kk........kk...', '...dd........dd...'],
  plane: [
    '..........................',
    'dddd......................',
    '.dppddddddd...............',
    '..dppppppppddddddd........',
    '...dppppppppppppppdddddddd',
    '....ddppppppqqqqqqqqddd...',
    '......dqqqqqqqqqqddd......',
    '.......dqqqqqqddd.........',
    '........dqqddd............',
    '.........dd...............'
  ],
  match: [
    '.OO.',
    'OOOO',
    'EEEE',
    '.EE.',
    '.mn.',
    '.mn.',
    '.mn.',
    '.mn.',
    '.mn.',
    '.mn.',
    '.mn.',
    '.mn.',
    '.mn.',
    '.mn.',
    '.mn.',
    '.mn.'
  ]
}

const made = new Map<GearName, Picture>()

/** Read from its rows on first use, then kept: the same object every time. */
export function pictureOf(name: GearName): Picture {
  const known = made.get(name)
  if (known) return known
  const lines = rows[name]
  const picture: Picture = {
    width: lines[0].length,
    height: lines.length,
    pixels: lines.flatMap((line) => Array.from(line, (letter) => (letter === '.' ? null : (letter as Ink))))
  }
  made.set(name, picture)
  return picture
}
