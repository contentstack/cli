import isEmpty from 'lodash/isEmpty';

// lodash's map, omit and pick bring in over a hundred files, which only commands that write content need.
/* eslint-disable @typescript-eslint/no-require-imports */
const load = {
  get map(): typeof import('lodash/map') {
    return require('lodash/map');
  },
  get omit(): typeof import('lodash/omit') {
    return require('lodash/omit');
  },
  get pick(): typeof import('lodash/pick') {
    return require('lodash/pick');
  },
};
/* eslint-enable @typescript-eslint/no-require-imports */

function getKeysFromArray(keys: string[], obj: any): string {
  let keyName = "";
  keys.forEach((key: string) => {
    keyName += keyName ? `_${obj[key]}` : obj[key];
  });

  return keyName;
}

function mapKeyAndVal(
  array: Array<Record<string, any>>,
  keyName: string | string[],
  omitKeys: Array<string> = []
): Record<string, unknown> {
  const { map, omit } = load;
  return Object.assign(
    {},
    ...map(array, (row) => {
      if (Array.isArray(keyName))
        return { [getKeysFromArray(keyName, row)]: omit(row, omitKeys) };
      return { [row[keyName]]: omit(row, omitKeys) };
    })
  );
}

function getMetaData(
  array: Array<Record<string, any>>,
  pickKeys: Array<string>,
  handler?: (array: Array<Record<string, any>>) => void
): Array<Record<string, unknown>> | undefined {
  if (handler instanceof Function) handler(array);
  if (isEmpty(array) || isEmpty(pickKeys)) return;

  const { map, pick } = load;
  return map(array, (row: any) => pick(row, pickKeys));
}

export { mapKeyAndVal, getMetaData };
