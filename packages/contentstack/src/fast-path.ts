import { Config } from '@oclif/core';
import HelpClass from './help';

const HELP_FLAGS = new Set(['--help', '-h']);
const VERSION_FLAGS = new Set(['--version', '-v']);

/** True when the arguments ask for help, following the same rule as oclif: flags after `--` do not count. */
function asksForHelp(argv: string[]): boolean {
  const end = argv.indexOf('--');
  const args = end === -1 ? argv : argv.slice(0, end);
  return argv.length === 0 || args.some((arg) => HELP_FLAGS.has(arg));
}

/**
 * Answers version and help requests straight from the oclif manifests, without the init hooks.
 * Those hooks load the config store, logger and SDK setup, which this output does not use.
 *
 * Returns false for everything else, including unknown and opt-in commands, so they take the normal route.
 */
export async function runFastPath(argv: string[], root: string): Promise<boolean> {
  const isVersion = VERSION_FLAGS.has(argv[0]);
  if (!isVersion && !asksForHelp(argv)) return false;

  let config: Config;
  try {
    config = await Config.load(root);
  } catch {
    return false; // let oclif load it again and report the problem with its usual message and exit code
  }

  if (isVersion) {
    process.stdout.write(`${config.userAgent}\n`);
    return true;
  }

  const [id] = argv;
  const isRootHelp = id === undefined || HELP_FLAGS.has(id);
  if (!isRootHelp && !config.findCommand(id)) return false;

  const help = new HelpClass(config, config.pjson.oclif.helpOptions);
  await help.showHelp(argv);
  return true;
}
