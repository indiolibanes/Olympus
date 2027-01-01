import { forumLetters } from '../src/rhea/library/forum-contract.mjs';

// A finished letter is renamed to the letter alone ("F"). "Letter F" is a topic that was never rebuilt.
export const finalLetter = title => {
  const name = title.normalize('NFKC').trim().toUpperCase();
  return [...forumLetters].find(letter => letter === name);
};
