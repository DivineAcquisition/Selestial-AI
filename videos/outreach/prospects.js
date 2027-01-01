/* Who each film is for. `name` and `company` are on screen and spoken; `company` also replaces the demo company's name in
   every app screen. `cuts` are where each spoken line starts and ends, in seconds, in takes/<key>.wav (README.md).
   Plain JSON after the first "=": score.py reads this file too. */
window.PROSPECTS = {
  "general": {
    "name": "", "company": "",
    "cuts": { "o1": [0, 2.27], "o2": [2.63, 6.01], "o3": [6.42, 7.62], "z1": [8.31, 8.83], "z2": [8.86, 11.24], "z3": [11.46, 14.6], "z4": [15.14, 16.76] }
  },
  "harbor-pine": {
    "name": "Jordan", "company": "Harbor Pine Cleaning",
    "cuts": { "o1": [0, 2.53], "o2": [2.88, 6.21], "o3": [6.57, 7.67], "z1": [8.42, 8.99], "z2": [9.11, 11.97], "z3": [12.28, 15.57], "z4": [16.09, 17.76] }
  }
};
