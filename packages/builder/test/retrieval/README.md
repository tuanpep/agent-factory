# Retrieval set

Questions with their expected passages, in English and Vietnamese, to judge changes to knowledge search. All content
is original and synthetic.

```sh
bun run eval:retrieval              # tables, and the questions missed in the top 5
bun run eval:retrieval -- --json    # every question's ranks
bun run eval:retrieval -- --no-context   # as with the `knowledge.context` setting off
```

It splits the documents with `KnowledgeIndex.chunk`, indexes them in the memory `KnowledgeStore` and searches with
keywords only: no embeddings, model or database, so every run gives the same numbers. The PostgreSQL adapter ranks the
same way (see the parity test in `../knowledge.test.ts`). `RetrievalEval.run` in `../../src/retrieval-eval.ts` takes
another `store` or `chunk` function to compare against.

## Reranker

```sh
bun run eval:retrieval -- --reranker http://localhost:8000/v1/rerank --reranker-model <name>
```

Adds the `knowledge.reranker` step over the first 20 hits and reports its latency and how often it fell back. Compare
with a run without the flag. No gain or latency has been measured with a real reranking model yet.

## The set

`v1/set.json` lists the documents (in `v1/documents`) and the questions. An expected passage is a document and a
verbatim quote from it, so it stays valid when chunk boundaries change: a hit is relevant when it comes from that
document and contains the quote. A quote that no chunk holds whole counts as missed and is listed as unreachable.

| category       | what it tests                                                           |
| -------------- | ----------------------------------------------------------------------- |
| direct         | the question shares its words with the passage                          |
| rare-word      | a code or uncommon term, in some questions buried among common words    |
| distractor     | a long passage elsewhere repeats the question's words without answering |
| paraphrase     | the answer uses different words                                         |
| multi-passage  | two passages in different documents                                     |
| no-diacritics  | Vietnamese typed without tone marks                                     |
| cross-language | the question and the passage are in different languages                 |

Do not edit a published version's documents or questions, because its numbers stop being comparable. Add `v2` beside
it instead and point `../../src/retrieval-eval-cli.ts` at it.

Limits: the set is small (12 documents, 29 chunks), so read recall@1, MRR and nDCG rather than recall@10, and treat a
change in one or two questions of a small category as noise.

## Baseline

Set v1, keyword ranking, 1200-character chunks with 150 overlap, 2026-12-25.

| group          | questions | recall@1 | recall@3 | recall@5 | recall@10 | MRR@10 | nDCG@10 |
| -------------- | --------: | -------: | -------: | -------: | --------: | -----: | ------: |
| all            |        51 |    0.637 |    0.775 |    0.873 |     0.922 |  0.752 |   0.788 |
| en             |        25 |    0.580 |    0.760 |    0.840 |     0.920 |  0.707 |   0.757 |
| vi             |        26 |    0.692 |    0.788 |    0.904 |     0.923 |  0.796 |   0.818 |
| direct         |         9 |    1.000 |    1.000 |    1.000 |     1.000 |  1.000 |   1.000 |
| rare-word      |        15 |    0.600 |    0.800 |    1.000 |     1.000 |  0.743 |   0.806 |
| distractor     |        11 |    0.818 |    1.000 |    1.000 |     1.000 |  0.909 |   0.933 |
| paraphrase     |         7 |    0.286 |    0.286 |    0.571 |     0.857 |  0.388 |   0.495 |
| multi-passage  |         4 |    0.375 |    0.875 |    0.875 |     1.000 |  0.875 |   0.841 |
| cross-language |         2 |    0.000 |    0.000 |    0.000 |     0.000 |  0.000 |   0.000 |
| no-diacritics  |         3 |    0.667 |    0.667 |    0.667 |     0.667 |  0.667 |   0.667 |

## BM25 keyword ranking

The same set and chunking with BM25 scoring (k1 1.2, b 0.75), 2026-12-25. Compare with the baseline above: overall MRR and
nDCG improved, while Vietnamese recall@1 and overall recall@10 fell; en-16 and en-17 (paraphrase) rank lower than before.

| group          | questions | recall@1 | recall@3 | recall@5 | recall@10 | MRR@10 | nDCG@10 |
| -------------- | --------: | -------: | -------: | -------: | --------: | -----: | ------: |
| all            |        51 |    0.686 |    0.853 |    0.882 |     0.902 |  0.795 |   0.817 |
| en             |        25 |    0.720 |    0.840 |    0.840 |     0.880 |  0.806 |   0.824 |
| vi             |        26 |    0.654 |    0.865 |    0.923 |     0.923 |  0.785 |   0.811 |
| direct         |         9 |    1.000 |    1.000 |    1.000 |     1.000 |  1.000 |   1.000 |
| rare-word      |        15 |    0.733 |    1.000 |    1.000 |     1.000 |  0.856 |   0.893 |
| distractor     |        11 |    0.818 |    1.000 |    1.000 |     1.000 |  0.909 |   0.933 |
| paraphrase     |         7 |    0.286 |    0.429 |    0.571 |     0.714 |  0.389 |   0.466 |
| multi-passage  |         4 |    0.500 |    0.875 |    1.000 |     1.000 |  1.000 |   0.943 |
| cross-language |         2 |    0.000 |    0.000 |    0.000 |     0.000 |  0.000 |   0.000 |
| no-diacritics  |         3 |    0.667 |    0.667 |    0.667 |     0.667 |  0.667 |   0.667 |

## Passages along document structure

Passages split at headings, and each is searched with its document name and the headings above it that its text does
not say (`knowledge.context`, on by default). The set goes from 29 chunks to 80, 2026-12-25. Each passage is smaller, so
the same k now returns less text: compare with the BM25 table above with that in mind.

| group      | setting     | recall@1 | recall@3 | recall@5 | recall@10 | MRR@10 | nDCG@10 |
| ---------- | ----------- | -------: | -------: | -------: | --------: | -----: | ------: |
| all        | context on  |    0.706 |    0.863 |    0.902 |     0.902 |  0.806 |   0.830 |
| all        | context off |    0.627 |    0.843 |    0.882 |     0.882 |  0.755 |   0.787 |
| en         | context on  |    0.680 |    0.880 |    0.880 |     0.880 |  0.793 |   0.816 |
| vi         | context on  |    0.731 |    0.846 |    0.923 |     0.923 |  0.819 |   0.844 |
| paraphrase | context on  |    0.143 |    0.429 |    0.714 |     0.714 |  0.326 |   0.421 |

Smaller passages alone score below the BM25 table at rank 1; the added context is what puts them above it. Paraphrase
recall@1 and MRR fell either way. Vectors are not measured here.
