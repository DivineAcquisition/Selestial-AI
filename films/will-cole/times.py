"""When things happen, in seconds, for both cuts. film.js repeats X, TEAM and END; keep them the same."""
X = {"result": 0.0, "words": -3.0}  # the cut without a number has a shorter opening, so everything after it is 3 s earlier
TEAM, END, LENGTH = 17.75, 23.75, 30.0
# Will's footage: (film time, second of his video). He plays from the first to the second mark, then cuts to the second pair.
FOOTAGE = [(6.0, .55), (9.42, 10.72)]
WILL = {"will/a": 6.0 + (.94 - .55), "will/b": 9.42 + (10.93 - 10.72)}


def times(cut):
    x = X[cut]; opening = {"1a": .15, "1b": 3.6} if cut == "result" else {"2a": .15, "2b": 1.62}
    return {**opening, **{k: round(v + x, 3) for k, v in {**WILL, "3a": TEAM + .4, "8a": TEAM + 3.75, "0a": END + .45, "0b": END + 2.5}.items()}}
