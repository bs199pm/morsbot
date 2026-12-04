# Wordle word lists

Guesses use the public-domain ENABLE (Enhanced North American Benchmark Lexicon) list by Alan Beale and Mendel Cooper, downloaded on 2026-09-26 from the [dolph/dictionary mirror](https://github.com/dolph/dictionary/blob/master/enable1.txt) via https://cdn.jsdelivr.net/gh/dolph/dictionary@master/enable1.txt.

Original file SHA-256: 3f16130220645692ed49c7134e24a18504c2ca55b3c012f7290e3e77c63b1a89

Only lowercase ASCII words of lengths 4, 5, and 6 are retained, deduplicated and sorted in guesses.ts. Counts: 4 letters: 3903; 5 letters: 8636; 6 letters: 15232.

ENABLE was released into the public domain. Its original notice permits use and redistribution, including in games, and requests credit to its authors. See the [ENABLE notice reproduced in SCOWL](https://github.com/wooorm/dictionaries/blob/main/dictionaries/en-GB/license). The underlying list remains public domain.

answers.ts is a separately curated collection of familiar words, not the official NYT answer list. It avoids proper names, obscure terms and routine plurals. All answers must also exist in the guess dictionary; tests enforce this. To expand answers, edit answers.ts and run the Wordle tests. To update guesses, apply the filter above to a fresh ENABLE download and update this source hash and counts.

Both lists compile into the server code, requiring no runtime download or additional asset-copy path. Each round chooses uniformly at random from answers of the selected length. Replay excludes the immediately previous answer; unrelated rounds can repeat.
