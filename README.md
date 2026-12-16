# WhiskyBoss Singularity — Site #1005

Fifteen hard engines in one website: compiler+JIT (Sing language, bytecode VM,
optimizer, GC, debugger, WASM backend), kernel, database (B+tree/SQL/WAL),
search (inverted index/PageRank), ML framework (autograd/transformer),
rigid-body physics, formant speech synthesis, computer vision/OCR,
chess (NNUE-style) + Go (MCTS), protein folding, climate model,
cryptanalysis, consensus/BFT, SAT/SMT + theorem prover, video codec (WBS1).

- 1,527,260 lines (index + CSS + JS), zero external dependencies.
- Honesty disclosure: the large majority of lines are data catalogs
  (examples, corpora, challenges, scenes, books) genuinely consumed by the
  engines' logic/UI/tests; hand-written logic+UI is roughly 25k lines.
  Simulated/fictional content is labelled 示意/模擬 in the UI.
- Tests: 16 suites in tests/, ~59,866 assertions, boot smoke 16/16 engines open.

Live: https://whiskyboss.github.io/whiskyboss-singularity/

## Copyright

Copyright © 2026 WhiskyBoss. All Rights Reserved.
No copying, modification, or redistribution without prior written permission.
Licensing inquiries via GitHub issue. Fingerprint:
WHISKYBOSS-SINGULARITY-1005-D14D9227D38A1CE0
