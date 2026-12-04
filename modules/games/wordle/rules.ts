import {answers} from './answers.js';
import {validGuesses} from './guesses.js';

export type WordLength=4|5|6;
export type Mark='correct'|'present'|'absent';
export const isWordLength=(value:unknown):value is WordLength=>value===4||value===5||value===6;
export const maxGuesses=6;
export function chooseAnswer(length:WordLength,previous?:string):string {
  const pool=answers[length].filter(word=>word!==previous);
  return pool[Math.floor(Math.random()*pool.length)];
}
export function parseGuess(value:unknown,length:WordLength):{word:string}|{error:string} {
  if(typeof value!=='string'||!new RegExp(`^[a-zA-Z]{${length}}$`).test(value.trim()))return {error:`Enter a ${length}-letter word.`};
  const word=value.trim().toLowerCase();
  return validGuesses.has(word)?{word}:{error:'Not in the word list. Try another word.'};
}
// Reserve exact matches first; each remaining answer letter can be used once.
export function scoreGuess(answer:string,guess:string):Mark[] {
  const remaining=answer.split('');
  const marks:Mark[]=Array(answer.length).fill('absent');
  for(let i=0;i<answer.length;i++)if(guess[i]===answer[i]){marks[i]='correct';remaining[i]='';}
  for(let i=0;i<answer.length;i++)if(marks[i]!=='correct'){
    const index=remaining.indexOf(guess[i]);
    if(index>=0){marks[i]='present';remaining[index]='';}
  }
  return marks;
}
export function letterMarks(answer:string,guesses:readonly string[]):Record<string,Mark> {
  const result:Record<string,Mark>={},rank={absent:0,present:1,correct:2};
  for(const guess of guesses)scoreGuess(answer,guess).forEach((mark,i)=>{
    const letter=guess[i];if(result[letter]===undefined||rank[mark]>rank[result[letter]])result[letter]=mark;
  });
  return result;
}
