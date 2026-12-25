/* Who each film is for. `name` and `company` are on screen and spoken; `company` also replaces the demo company's name in
   every app screen. `cuts` are where each spoken line starts and ends, in seconds, in takes/<key>.wav (README.md).
   Plain JSON after the first "=": score.py reads this file too. */
window.PROSPECTS = {
  "general": {
    "name": "", "company": "",
    "cuts": { "o1": [0, 1.24], "o2": [1.44, 6.32], "c1": [7.06, 8.5], "c2": [8.72, 10.05], "c3": [10.19, 15.05], "c4": [15.58, 17.55], "c5": [17.82, 18.5] }
  },
  "harbor-pine": {
    "name": "Jordan", "company": "Harbor Pine Cleaning",
    "cuts": { "o1": [0, 1.56], "o2": [1.77, 6.42], "c1": [7.38, 9.0], "c2": [9.19, 10.5], "c3": [10.63, 16.2], "c4": [16.69, 18.65], "c5": [18.9, 19.55] }
  }
};
