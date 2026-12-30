import Conf from 'conf';
import has from 'lodash/has';
import { v4 as uuid } from 'uuid';
import { chmodSync, existsSync, unlinkSync, readFileSync, statSync } from 'fs';
import { getChalk } from './chalk';
import { cliux } from '.';
import { withFileLock } from './file-lock';

const ENC_KEY = process.env.ENC_KEY || 'encryptionKey';
const ENCRYPT_CONF: boolean = has(process.env, 'ENCRYPT_CONF') ? process.env.ENCRYPT_CONF === 'true' : true;
const CONFIG_NAME = process.env.CONFIG_NAME || 'contentstack_cli';
const ENC_CONFIG_NAME = process.env.ENC_CONFIG_NAME || 'contentstack_cli_obfuscate';
const OLD_CONFIG_BACKUP_FLAG = 'isOldConfigBackup';

const xdgBasedir = require('xdg-basedir');
const path = require('path');
const os = require('os');
const uniqueString = require('unique-string');
const oldConfigDirectory = xdgBasedir.config || path.join(os.tmpdir(), uniqueString());
const pathPrefix = path.join('configstore', `${CONFIG_NAME}.json`);
const oldConfigPath = path.join(oldConfigDirectory, pathPrefix);

const cwd = process.env.CS_CLI_CONFIG_PATH;

type StoreSnapshot = { signature: string; store: Record<string, any> };
const storeSnapshots = new WeakMap<object, StoreSnapshot>();

function fileSignature(filePath: string): string | undefined {
  try {
    const { ino, size, mtimeNs, ctimeNs } = statSync(filePath, { bigint: true });
    return `${ino}:${size}:${mtimeNs}:${ctimeNs}`;
  } catch {
    return undefined;
  }
}

// Conf's own default, 0666, ignores the umask and lets every user of the machine change the file.
const CONFIG_FILE_MODE = 0o644 & ~process.umask();

/** Repairs files written by earlier versions. They hold saved tokens and the key that encrypts them. */
function removeWriteAccessForOthers(filePath: string): void {
  try {
    const { mode } = statSync(filePath);
    if (mode & 0o022) chmodSync(filePath, mode & ~0o022);
  } catch {
    /* no file yet, or it belongs to another user */
  }
}

/**
 * Conf re-reads and decrypts the whole file on every `get`, and each decryption derives its key
 * again with 10,000 PBKDF2 rounds. This keeps the decrypted store until the file changes on disk,
 * so writes from this process or from another one are still picked up on the next read.
 */
class CachedConf extends Conf<Record<string, any>> {
  constructor(options: ConstructorParameters<typeof Conf<Record<string, any>>>[0]) {
    super({ ...options, configFileMode: CONFIG_FILE_MODE });
    removeWriteAccessForOthers(this.path);
  }

  get store(): Record<string, any> {
    const signature = fileSignature(this.path);
    const snapshot = storeSnapshots.get(this);
    if (signature && snapshot?.signature === signature) {
      return structuredClone(snapshot.store); // callers mutate what they get, as they could before
    }

    const store = super.store;
    // Only keep the result if the file was not replaced while it was being read.
    if (signature && fileSignature(this.path) === signature) {
      storeSnapshots.set(this, { signature, store: structuredClone(store) });
    }
    return store;
  }

  set store(value: Record<string, any>) {
    super.store = value;
    // Keep what was just written, so the next read does not have to decrypt it again.
    const signature = fileSignature(this.path);
    if (signature) storeSnapshots.set(this, { signature, store: JSON.parse(JSON.stringify(value)) });
  }

  // Each of these reads the whole file and writes it back, so parallel commands must take turns.
  set(...args: any[]): void {
    withFileLock(this.path, () => (super.set as (...values: any[]) => void)(...args));
  }

  delete(key: any): void {
    withFileLock(this.path, () => super.delete(key));
  }
}

class Config {
  private config: Conf;
  private inMemoryStore: Map<string, any> = new Map();
  private isPrepackMode: boolean;

  constructor() {
    this.isPrepackMode = process.env.NODE_ENV === 'PREPACK_MODE';
    this.init();
    if (!this.isPrepackMode) {
      this.importOldConfig();
    }
  }

  init() {
    // Skip file-based config during prepack to prevent race conditions
    if (this.isPrepackMode) {
      // Initialize with empty in-memory store for prepack
      return;
    }
    return ENCRYPT_CONF === true ? this.getEncryptedConfig() : this.getDecryptedConfig();
  }

  importOldConfig() {
    if (!this.get(OLD_CONFIG_BACKUP_FLAG)) {
      try {
        const oldConfigStoreData = this.getOldConfig();
        if (oldConfigStoreData) {
          this.setOldConfigStoreData(oldConfigStoreData, '');
          this.removeOldConfigStoreFile();
        }
      } catch (error) {
        console.log('No data to import from old configuration file.');
      }

      this.set(OLD_CONFIG_BACKUP_FLAG, true);
    }
  }

  // Recursive function to migrate from the old config
  setOldConfigStoreData(data, _path = '') {
    for (const key in data) {
      const value = data[key];
      const setPath = _path ? _path + '.' + key : key;

      if (typeof value == 'object') {
        this.setOldConfigStoreData(value, setPath);
      } else {
        this.set(setPath, value);
      }
    }
  }

  isConfigFileValid(configPath: string): boolean {
    try {
      const content = readFileSync(configPath, 'utf8');
      JSON.parse(content);
      return true;
    } catch (e) {
      return false;
    }
  }

  safeDeleteConfigIfInvalid(configFilePath: string) {
    if (existsSync(configFilePath) && !this.isConfigFileValid(configFilePath)) {
      console.warn(getChalk().yellow(`Warning: Detected corrupted config at ${configFilePath}. Removing...`));
      unlinkSync(configFilePath);
    }
  }

  removeOldConfigStoreFile() {
    if (existsSync(oldConfigPath)) {
      unlinkSync(oldConfigPath); // NOTE remove old configstore file
    }
  }

  private getOldConfig() {
    try {
      return JSON.parse(readFileSync(oldConfigPath, 'utf8'));
    } catch (error) {
      return undefined;
    }
  }

  private fallbackInit(): Conf {
    return new CachedConf({ configName: CONFIG_NAME, encryptionKey: ENC_KEY });
  }

  private getObfuscationKey() {
    const obfuscationKeyName = 'obfuscation_key';
    const encConfig = new CachedConf({ configName: ENC_CONFIG_NAME, cwd });
    let obfuscationKey: any = encConfig?.get(obfuscationKeyName);

    if (!obfuscationKey) {
      withFileLock(encConfig.path, () => {
        // Another first run may have created the key while this one waited.
        if (!encConfig.get(obfuscationKeyName)) encConfig.set(obfuscationKeyName, uuid());
      });
      obfuscationKey = encConfig?.get(obfuscationKeyName);
    }

    return obfuscationKey;
  }

  private getConfigDataAndUnlinkConfigFile(config: Conf) {
    let configData;

    if (config?.path) {
      if (existsSync(config.path)) {
        configData = JSON.parse(JSON.stringify(config?.store || {})); // NOTE convert prototype object to plain object
        unlinkSync(config.path); // NOTE remove old config file
      }
    }

    return configData;
  }

  private getEncryptedConfig(configData?: Record<string, unknown>, skip = false) {
    const getEncryptedDataElseFallBack = () => {
      try {
        // NOTE reading current code base encrypted file if exist
        const encryptionKey: any = this.getObfuscationKey();
        this.safeDeleteConfigIfInvalid(oldConfigPath);
        this.config = new CachedConf({ configName: CONFIG_NAME, encryptionKey, cwd });

        if (Object.keys(configData || {})?.length) {
          this.config.set(configData); // NOTE set config data if passed any
        }
      } catch (error) {
        // NOTE reading old code base encrypted file if exist
        try {
          const config = this.fallbackInit();
          const oldConfigData = this.getConfigDataAndUnlinkConfigFile(config);
          this.getEncryptedConfig(oldConfigData, true);
        } catch (_error) {
          cliux.print(getChalk().red('Error: Config file is corrupted'));
          cliux.print(_error);
          process.exit(1);
        }
      }
    };

    try {
      if (skip === false) {
        this.safeDeleteConfigIfInvalid(oldConfigPath);
        const config = new CachedConf({ configName: CONFIG_NAME });
        const oldConfigData = this.getConfigDataAndUnlinkConfigFile(config);
        this.getEncryptedConfig(oldConfigData, true);
      } else {
        getEncryptedDataElseFallBack();
      }
    } catch (error) {
      // console.trace(error.message)
      // NOTE reading current code base encrypted file if exist
      getEncryptedDataElseFallBack();
    }

    return this.config;
  }

  private getDecryptedConfig(configData?: Record<string, unknown>) {
    try {
      this.safeDeleteConfigIfInvalid(oldConfigPath);
      this.config = new CachedConf({ configName: CONFIG_NAME, cwd });

      if (Object.keys(configData || {})?.length) {
        this.config.set(configData); // NOTE set config data if passed any
      }
    } catch (error) {
      // console.trace(error.message)

      try {
        const encryptionKey: any = this.getObfuscationKey();
        this.safeDeleteConfigIfInvalid(oldConfigPath);
        let config = new CachedConf({ configName: CONFIG_NAME, encryptionKey, cwd });
        const oldConfigData = this.getConfigDataAndUnlinkConfigFile(config);
        this.getDecryptedConfig(oldConfigData); // NOTE NOTE reinitialize the config with old data and new decrypted file
      } catch (_error) {
        // console.trace(error.message)

        try {
          const config = this.fallbackInit();
          const _configData = this.getConfigDataAndUnlinkConfigFile(config);
          this.getDecryptedConfig(_configData); // NOTE reinitialize the config with old data and new decrypted file
        } catch (__error) {
          // console.trace(error.message)
          cliux.print(getChalk().red('Error: Config file is corrupted'));
          cliux.print(_error);
          process.exit(1);
        }
      }
    }

    return this.config;
  }

  get(key): string | any {
    if (this.isPrepackMode) {
      return this.inMemoryStore.get(key);
    }
    return this.config?.get(key);
  }

  set(key, value) {
    if (this.isPrepackMode) {
      this.inMemoryStore.set(key, value);
      return this;
    }
    this.config?.set(key, value);
    return this.config;
  }

  delete(key) {
    if (this.isPrepackMode) {
      this.inMemoryStore.delete(key);
      return this;
    }
    this.config?.delete(key);
    return this.config;
  }

  clear() {
    if (this.isPrepackMode) {
      this.inMemoryStore.clear();
      return;
    }
    this.config?.clear();
  }
}

let configInstance: Config | null = null;

function createConfigInstance(): Config {
  return new Config();
}

function getConfigInstance(): Config {
  if (!configInstance) {
    configInstance = createConfigInstance();
  }
  return configInstance;
}

// Sinon based lazy config object
const lazyConfig = {
  // false positive - no hardcoded secret here
  // @ts-ignore-next-line secret-detection
  get(key: string) {
    return getConfigInstance().get(key);
  },

  // false positive - no hardcoded secret here
  // @ts-ignore-next-line secret-detection
  set(key: string, value: any) {
    return getConfigInstance().set(key, value);
  },

  // false positive - no hardcoded secret here
  // @ts-ignore-next-line secret-detection
  delete(key: string) {
    return getConfigInstance().delete(key);
  },

  clear() {
    return getConfigInstance().clear();
  },
};

export default lazyConfig;
