import type {GameRegistration} from './registration.js';
import {TicTacToeGame} from './tic-tac-toe/game.js';
import {ConnectFourGame} from './connect-four/game.js';
import {DotsAndBoxesGame} from './dots-and-boxes/game.js';
import {ChessGame} from './chess/game.js';
import {CheckersGame} from './checkers/game.js';
import {BattleshipGame} from './battleship/game.js';
import {SudokuGame} from './sudoku/game.js';
import {TwentyFortyEightGame} from './2048/game.js';
import {FillerGame} from './filler/game.js';
import {WordleGame} from './wordle/game.js';
import {QuoridorGame} from './quoridor/game.js';

// A game is installed by its import and entry here; no other game depends on it.
export const registeredGames: GameRegistration[] = [TicTacToeGame, ConnectFourGame, DotsAndBoxesGame, ChessGame, CheckersGame, BattleshipGame, SudokuGame, TwentyFortyEightGame, FillerGame, WordleGame, QuoridorGame];
