/** Loads winston when the first logger is created, because most commands start without writing a log line. */
export function loadWinston(): typeof import('winston') {
  return require('winston'); // eslint-disable-line @typescript-eslint/no-require-imports
}
