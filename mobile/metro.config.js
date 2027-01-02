// Metro for the mobile app only. It resolves packages from mobile/node_modules (and packages' own nested
// node_modules) and never from the web app one folder up: only this folder is watched, and the web app's
// node_modules, src and the Convex backend are blocked, so nothing from Next.js or the backend can be bundled by
// accident. The backend's generated API is imported as types only (src/lib/convex.ts) and is erased before bundling.
const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

const root = path.resolve(__dirname, "..");
const escape = (p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const outside = ["node_modules", "src", "convex"].map((dir) => new RegExp(`^${escape(path.join(root, dir))}(/|\\\\).*`));

const config = getDefaultConfig(__dirname);
config.watchFolders = [__dirname];
config.resolver.nodeModulesPaths = [path.resolve(__dirname, "node_modules")];
config.resolver.blockList = [...[].concat(config.resolver.blockList ?? []), ...outside];

module.exports = config;
