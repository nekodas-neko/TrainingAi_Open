const { getDefaultConfig } = require('expo/metro-config');
const { trimmedResolver, writeLatestChangelog } = require('./scripts/metro/bundle-trims.cjs');

const config = getDefaultConfig(__dirname);
config.resolver.assetExts.push('wasm');

// #4992: ship the newest release note, not every one. See scripts/metro/bundle-trims.cjs.
writeLatestChangelog();
config.resolver.resolveRequest = trimmedResolver(config.resolver.resolveRequest);

const enhanceMiddleware = config.server.enhanceMiddleware;
config.server.enhanceMiddleware = (middleware, server) => {
  const nextMiddleware = enhanceMiddleware ? enhanceMiddleware(middleware, server) : middleware;
  return (request, response, next) => {
    response.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    response.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
    return nextMiddleware(request, response, next);
  };
};

module.exports = config;
