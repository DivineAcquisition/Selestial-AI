/* Who each film is for. `name` and `company` are on screen and spoken; `company` also replaces the demo company's name in
   every app screen. `cuts` are where each spoken line starts and ends, in seconds, in takes/<key>.wav (README.md).
   Plain JSON after the first "=": score.py reads this file too. */
window.PROSPECTS = {
  "general": {
    "name": "", "company": "",
    "cuts": { "o1": [0, 2.5], "o2": [2.79, 6.46], "o3": [6.99, 8.34], "z1": [8.95, 9.47], "z2": [9.52, 11.98], "z3": [12.14, 15.78], "z4": [16.2, 18.05] }
  },
  "harbor-pine": {
    "name": "Jordan", "company": "Harbor Pine Cleaning",
    "cuts": { "o1": [0, 2.76], "o2": [3.1, 6.66], "o3": [7.24, 8.8], "z1": [9.53, 10.25], "z2": [10.35, 13.55], "z3": [13.84, 17.42], "z4": [17.98, 19.85] }
  }
};
