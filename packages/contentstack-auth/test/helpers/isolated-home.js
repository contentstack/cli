/**
 * Gives the test run its own home folder, so tests neither depend on nor change the
 * configuration (region, login, tokens) of the machine they run on.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'csdx-test-home-'));
process.on('exit', () => fs.rmSync(home, { recursive: true, force: true }));

Object.assign(process.env, {
  HOME: home,
  USERPROFILE: home,
  APPDATA: path.join(home, 'AppData', 'Roaming'),
  LOCALAPPDATA: path.join(home, 'AppData', 'Local'),
  XDG_CONFIG_HOME: path.join(home, '.config'),
});
fs.mkdirSync(process.env.XDG_CONFIG_HOME, { recursive: true });

const { configHandler } = require('@contentstack/cli-utilities');

configHandler.set('region', {
  name: 'AWS-NA',
  cma: 'https://api.contentstack.io',
  cda: 'https://cdn.contentstack.io',
  uiHost: 'https://app.contentstack.com',
  developerHubUrl: 'https://developerhub-api.contentstack.com',
  launchHubUrl: 'https://launch-api.contentstack.com',
  personalizeUrl: 'https://personalize-api.contentstack.com',
});
