# nonogram-solver

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/Jonesc2321601/nonogram-solver/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/Jonesc2321601/nonogram-solver/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

A solver for the clue-only nonogram instances this bounty ships: read `puzzle.txt` per instance, write `solution.txt` per instance, all ten inside one sixty-second wall.

The solver is exact line constraint propagation plus depth-first search. Each line's clue is compiled once into a small automaton (state = blocks completed, cells of the current block placed so far), and one forward/backward pass over that automaton counts every legal placement of the clue, so a cell is forced filled when it is covered by every placement and forced empty when by none. A contradiction is a count of zero. Rows and columns are reduced alternately through a queue of only the lines a change touched, which is what keeps a 65×69 board inside a few milliseconds per pass. Search commits the line with the fewest legal placements, tries the first of its unknown cells filled and then empty, and stops at the deadline rather than guessing: an unsolved instance is written as a blank grid of the right shape, which is legal output worth nothing rather than a broken file worth less.

## Run it

```sh
MAKEFUN_INPUT_DIR=./practice/input MAKEFUN_OUTPUT_DIR=./out node main.ts
```

`$MAKEFUN_INPUT_DIR` defaults to `/input` and `$MAKEFUN_OUTPUT_DIR` to `/output`; every subdirectory of the input directory is one instance and gets `out/<id>/solution.txt`.

## Shape of the code

- `main.ts` — puzzle reader, line automaton, propagation, search, and the driver that budgets the remaining wall time across the instances still unsolved.

## Licence

MIT, see `LICENSE`.