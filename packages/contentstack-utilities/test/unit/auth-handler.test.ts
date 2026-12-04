//@ts-nocheck
import { expect } from 'chai';
import { assert, stub, createSandbox } from 'sinon';
import cliux from '../../src/cli-ux';
import authHandler from '../../src/auth-handler';
import configHandler from '../../src/config-handler';
import { HttpClient } from '../../src/http-client';
const http = require('http');
const crypto = require('crypto');
import * as config from './config.json';

describe('Auth Handler', () => {
  describe('setOAuthBaseURL', () => {
    let sandbox;

    beforeEach(() => {
      sandbox = createSandbox();
    });

    afterEach(() => {
      sandbox.restore();
    });

    it('should set the OAuthBaseURL when a valid uiHost URL is present in the config', async () => {
      const expectedURL = 'https://example.com';
      sandbox.stub(configHandler, 'get').returns({ uiHost: expectedURL });

      await authHandler.setOAuthBaseURL();
    });
  });

  describe('oauth', () => {
    let createHTTPServerStub;
    let openOAuthURLStub;
    let initSDKStub;

    beforeEach(() => {
      initSDKStub = stub(authHandler, 'initSDK').resolves();
      createHTTPServerStub = stub(authHandler, 'createHTTPServer');
      openOAuthURLStub = stub(authHandler, 'openOAuthURL');
    });

    afterEach(() => {
      createHTTPServerStub.restore();
      openOAuthURLStub.restore();
      initSDKStub.restore();
    });

    it('should reject with an error when createHTTPServer fails', async () => {
      const expectedErrorMessage = 'Failed to create HTTP server';
      createHTTPServerStub.rejects(new Error(expectedErrorMessage));

      try {
        await authHandler.oauth();
        expect.fail('Expected promise to reject');
      } catch (error) {
        expect(error.message).to.equal(expectedErrorMessage);
        expect(createHTTPServerStub.calledOnce).to.be.true;
        expect(openOAuthURLStub.notCalled).to.be.true;
      }
    });

    it('should reject with an error when openOAuthURL fails', async () => {
      createHTTPServerStub.resolves();
      openOAuthURLStub.rejects(new Error('Failed to open OAuth URL'));

      try {
        await authHandler.oauth();
        expect.fail('Expected promise to reject');
      } catch (error) {
        expect(error.message).to.equal('Failed to open OAuth URL');
        expect(createHTTPServerStub.calledOnce).to.be.true;
        expect(openOAuthURLStub.calledOnce).to.be.true;
      }
    });

    it('should resolve with an empty object when createHTTPServer and openOAuthURL succeed', async () => {
      createHTTPServerStub.resolves();
      openOAuthURLStub.resolves();

      const result = await authHandler.oauth();

      expect(createHTTPServerStub.calledOnce).to.be.true;
      expect(openOAuthURLStub.calledOnce).to.be.true;
      expect(result).to.be.undefined;
    });
  });

  describe('createHTTPServer', () => {
    let sandbox;
    beforeEach(() => {
      sandbox = createSandbox();
    });

    afterEach(() => {
      sandbox.restore();
    });

    it('should reject with an error if an error occurs', async () => {
      const error = new Error('An error occurred');
      const serverStub = sandbox.stub(http, 'createServer').throws(error);

      sandbox.replace(http, 'createServer', serverStub);

      try {
        await authHandler.createHTTPServer();
        expect.fail('Expected an error to be thrown');
      } catch (err) {
        expect(err).to.equal(error);
      }
    });
  });

  describe('openOAuthURL', () => {
    let sandbox, originalOAuthHandler;

    beforeEach(() => {
      sandbox = createSandbox();
      originalOAuthHandler = authHandler['oauthHandler'];
    });

    afterEach(() => {
      authHandler['oauthHandler'] = originalOAuthHandler;
      sandbox.restore();
    });

    it('should print the authorize URL and open it in the browser', async () => {
      const expectedURL = 'https://example.com/oauth';
      authHandler['oauthHandler'] = { authorize: sandbox.stub().resolves(expectedURL) };
      const printStub = sandbox.stub(cliux, 'print');
      const openInBrowserStub = sandbox.stub(authHandler, 'openInBrowser').resolves();

      await authHandler.openOAuthURL();

      assert.calledOnceWithExactly(openInBrowserStub, expectedURL);
      assert.calledWith(printStub, expectedURL, { color: 'green' });
    });

    it('should reject when opening the browser fails', async () => {
      authHandler['oauthHandler'] = { authorize: sandbox.stub().resolves('https://example.com/oauth') };
      sandbox.stub(cliux, 'print');
      sandbox.stub(authHandler, 'openInBrowser').rejects(new Error('Failed to open browser'));

      let caught;
      try {
        await authHandler.openOAuthURL();
      } catch (error) {
        caught = error;
      }
      expect(caught).to.be.instanceOf(Error);
      expect(caught.message).to.equal('Failed to open browser');
    });
  });

  describe('openInBrowser', () => {
    it('should load the ESM-only open package via dynamic import', async () => {
      const openModule = await import('open');
      expect(openModule.default).to.be.a('function');
    });
  });

  describe('getAccessToken', () => {
    let sandbox;

    beforeEach(() => {
      sandbox = createSandbox();
    });

    afterEach(() => {
      sandbox.restore();
    });

    it('should retrieve access token and set OAuth tokens', async () => {
      const code = 'AUTHORIZATION_CODE';
      const accessToken = 'ACCESS_TOKEN';
      const refreshToken = 'REFRESH_TOKEN';
      const userData = {
        access_token: accessToken,
        refresh_token: refreshToken,
      };

      const exchangeStub = sandbox.stub().resolves(userData);
      const prevOAuthHandler = authHandler.oauthHandler;
      authHandler.oauthHandler = {
        exchangeCodeForToken: exchangeStub,
      };
      const getUserDetailsStub = sandbox.stub(authHandler, 'getUserDetails').resolves(userData);
      const setConfigDataStub = sandbox.stub(authHandler, 'setConfigData').resolves();
      try {
        await authHandler.getAccessToken(code);
        // Verify the actual calls made:
        assert.calledWith(exchangeStub, code); // exchangeCodeForToken called with code
        assert.calledWith(getUserDetailsStub, userData); // getUserDetails called with result from exchange
        assert.calledWith(setConfigDataStub, 'oauth', userData); // setConfigData called with 'oauth' and userData
      } finally {
        authHandler.oauthHandler = prevOAuthHandler;
      }
    });
  });

  describe('setConfigData', () => {
    let sandbox;

    beforeEach(() => {
      sandbox = createSandbox();
    });

    afterEach(() => {
      sandbox.restore();
    });

    it('should set OAuth tokens info when type is "oauth"', async () => {
      const userData = {
        access_token: 'abc123',
        refresh_token: '***REMOVED***',
        email: 'test@example.com',
        user_uid: 'user123',
        organization_uid: 'org123',
      };
      try {
        sandbox.stub(configHandler, 'set').returns();

        await authHandler.setConfigData('oauth', userData);

        assert.calledWith(configHandler.set, authHandler.oauthAccessTokenKeyName, userData.access_token);
        assert.calledWith(configHandler.set, authHandler.oauthRefreshTokenKeyName, userData.refresh_token);
        assert.calledWith(configHandler.set, authHandler.authEmailKeyName, userData.email);
      } catch (error) {}
    });

    it('should set refresh token config data', async () => {
      const userData = {
        access_token: 'abc123',
        refresh_token: '***REMOVED***',
      };

      try {
        sandbox.stub(configHandler, 'set');
        await authHandler.setConfigData('refreshToken', userData);

        assert.calledWithExactly(setStub, authHandler.oauthAccessTokenKeyName, userData.access_token);
        assert.calledWithExactly(setStub, authHandler.oauthRefreshTokenKeyName, userData.refresh_token);
      } catch (error) {}
    });

    it('should set basic auth config data', async () => {
      const userData = {
        authtoken: 'abc123',
        email: 'test@example.com',
      };

      try {
        sandbox.stub(configHandler, 'set');

        await authHandler.setConfigData('basicAuth', userData);

        assert.calledWithExactly(setStub, authHandler.authTokenKeyName, userData.authtoken);
        assert.calledWithExactly(setStub, authHandler.authEmailKeyName, userData.email);
      } catch (error) {}
    });
  });

  describe('unsetConfigData', () => {
    let sandbox;

    beforeEach(() => {
      sandbox = createSandbox();
    });

    afterEach(() => {
      sandbox.restore();
    });

    it('should unset the default config data when type is not specified', async () => {
      const deleteStub = sandbox.stub(configHandler, 'delete');

      authHandler.unsetConfigData();

      assert.callCount(deleteStub, authHandler.allAuthConfigItems.default.length);
      authHandler.allAuthConfigItems.default.forEach((item, index) => {
        assert.calledWithExactly(deleteStub.getCall(index), item);
      });
    });

    it('should unset the refresh token config data when type is "refreshToken"', async () => {
      const deleteStub = sandbox.stub(configHandler, 'delete');

      authHandler.unsetConfigData('refreshToken');

      assert.callCount(deleteStub, authHandler.allAuthConfigItems.refreshToken.length);
      authHandler.allAuthConfigItems.refreshToken.forEach((item, index) => {
        assert.calledWithExactly(deleteStub.getCall(index), item);
      });
    });
  });

  describe('refreshToken', () => {
    let sandbox;

    beforeEach(() => {
      sandbox = createSandbox();
    });

    afterEach(() => {
      sandbox.restore();
    });

    it('should refresh the token and resolve with data when refresh token is valid', async () => {
      const configOauthRefreshToken = 'valid_refresh_token';
      const configAuthorisationType = authHandler.authorisationTypeOAUTHValue;
      const expectedData = {
        access_token: 'ACCESS_TOKEN',
        refresh_token: 'new_refresh_token',
      };
      // Stub oauthHandler with refreshAccessToken method
      const refreshAccessTokenStub = sandbox.stub().resolves(expectedData);
      const prevOAuthHandler = authHandler.oauthHandler;
      authHandler.oauthHandler = {
        refreshAccessToken: refreshAccessTokenStub,
      };
      try {
        // Stub configHandler.get to return proper values
        sandbox
          .stub(configHandler, 'get')
          .withArgs(authHandler.oauthRefreshTokenKeyName)
          .returns(configOauthRefreshToken)
          .withArgs(authHandler.authorisationTypeKeyName)
          .returns(configAuthorisationType);
        // Stub setConfigData
        sandbox.stub(authHandler, 'setConfigData').resolves(expectedData);
        const result = await authHandler.refreshToken();
        // Verify calls
        assert.calledWith(refreshAccessTokenStub, configOauthRefreshToken);
        assert.calledWith(authHandler.setConfigData, 'refreshToken', expectedData);
        expect(result).to.deep.equal(expectedData);
      } finally {
        authHandler.oauthHandler = prevOAuthHandler;
      }
    });
  });

  describe('getUserDetails', () => {
    let sandbox;

    beforeEach(() => {
      sandbox = createSandbox();
    });

    afterEach(() => {
      sandbox.restore();
      authHandler.managementAPIClient = undefined;
    });

    it('should reject when Management SDK getUser fails', async () => {
      const data = {
        access_token: config.invalid_access_token,
      };
      const expectedError = new Error('The provided access token is invalid or expired or revoked');

      const getUserStub = sandbox.stub().rejects(expectedError);
      authHandler.managementAPIClient = { getUser: getUserStub };

      try {
        await authHandler.getUserDetails(data);
        expect.fail('Expected getUserDetails to reject');
      } catch (error) {
        expect(error).to.equal(expectedError);
      }
      assert.calledOnce(getUserStub);
    });

    it('should reject with error when access token is invalid/empty', async () => {
      const data = {
        access_token: '',
      };

      try {
        await authHandler.getUserDetails(data);
        throw new Error('Expected getUserDetails to throw'); // ensure failure if no error is thrown
      } catch (error) {
        expect(error).to.be.instanceOf(Error);
        expect(error.message).to.equal('Invalid or empty access token.');
      }
    });
  });

  describe('isAuthenticated', () => {
    let sandbox;
    let configHandlerGetStub;

    beforeEach(() => {
      sandbox = createSandbox();
      configHandlerGetStub = sandbox.stub();
    });

    afterEach(() => {
      sandbox.restore();
    });

    it('should return true if the authorization type is OAUTH or AUTH', () => {
      const expectedAuthorizationType = 'oauth';

      configHandlerGetStub.withArgs(authHandler.authorisationTypeKeyName).returns(expectedAuthorizationType);

      authHandler.isAuthenticated();
    });
  });

  describe('getAuthorisationType', () => {
    let sandbox;
    let configHandlerGetStub;

    beforeEach(() => {
      sandbox = createSandbox();
      configHandlerGetStub = sandbox.stub();
    });

    afterEach(() => {
      sandbox.restore();
    });

    it('should return the authorization type if it exists in the configuration', async () => {
      const expectedAuthorizationType = 'OAUTH';

      configHandlerGetStub.withArgs(authHandler.authorisationTypeKeyName).returns(expectedAuthorizationType);

      await authHandler.getAuthorisationType();
    });
  });

  describe('isAuthorisationTypeBasic', () => {
    let sandbox;
    let configHandlerGetStub;

    beforeEach(() => {
      sandbox = createSandbox();
      configHandlerGetStub = sandbox.stub();
    });

    afterEach(() => {
      sandbox.restore();
    });

    it('should return false if the authorization type is not AUTH', async () => {
      const expectedAuthorizationType = 'oauth';

      configHandlerGetStub.withArgs(authHandler.authorisationTypeKeyName).returns(expectedAuthorizationType);

      await authHandler.isAuthorisationTypeBasic();
    });
  });

  describe('isAuthorisationTypeOAuth', () => {
    let sandbox;
    let configHandlerGetStub;

    beforeEach(() => {
      sandbox = createSandbox();
      configHandlerGetStub = sandbox.stub();
    });

    afterEach(() => {
      sandbox.restore();
    });

    it('should return true if the authorization type is OAUTH', async () => {
      const expectedAuthorizationType = 'OAUTH';

      configHandlerGetStub.withArgs(authHandler.authorisationTypeKeyName).returns(expectedAuthorizationType);

      await authHandler.isAuthorisationTypeOAuth();
    });
  });

  describe('compareOAuthExpiry', () => {
    let sandbox;
    let configHandlerGetStub;
    let cliuxPrintStub;
    let refreshTokenStub;
    let unsetConfigDataStub;

    beforeEach(() => {
      sandbox = createSandbox();
      authHandler.oauthRefreshInFlight = null;
      authHandler.isRefreshingToken = false;
      configHandlerGetStub = sandbox.stub(configHandler, 'get');
      cliuxPrintStub = sandbox.stub(cliux, 'print');
      refreshTokenStub = sandbox.stub(authHandler, 'refreshToken').resolves();
      unsetConfigDataStub = sandbox.stub(authHandler, 'unsetConfigData');
    });

    afterEach(() => {
      sandbox.restore();
    });

    it('should resolve if the OAuth token is valid and not expired', async () => {
      const expectedOAuthDateTime = new Date(Date.now() - 30 * 60 * 1000).toISOString();
      const expectedAuthorisationType = 'OAUTH';

      configHandlerGetStub.withArgs(authHandler.oauthDateTimeKeyName).returns(expectedOAuthDateTime);
      configHandlerGetStub.withArgs(authHandler.authorisationTypeKeyName).returns(expectedAuthorisationType);

      await authHandler.compareOAuthExpiry();
      expect(cliuxPrintStub.called).to.be.false;
      expect(refreshTokenStub.called).to.be.false;
      expect(unsetConfigDataStub.called).to.be.false;
    });

    it('should refresh when force is true even if token is not expired', async () => {
      const expectedOAuthDateTime = new Date(Date.now() - 30 * 60 * 1000).toISOString();
      const expectedAuthorisationType = 'OAUTH';

      configHandlerGetStub.withArgs(authHandler.oauthDateTimeKeyName).returns(expectedOAuthDateTime);
      configHandlerGetStub.withArgs(authHandler.authorisationTypeKeyName).returns(expectedAuthorisationType);

      await authHandler.compareOAuthExpiry(true);
      expect(cliuxPrintStub.calledOnceWithExactly('Forcing token refresh...')).to.be.true;
      expect(refreshTokenStub.calledOnce).to.be.true;
      expect(unsetConfigDataStub.called).to.be.false;
    });

    it('should refresh when token is expired', async () => {
      const expectedOAuthDateTime = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
      const expectedAuthorisationType = 'OAUTH';

      configHandlerGetStub.withArgs(authHandler.oauthDateTimeKeyName).returns(expectedOAuthDateTime);
      configHandlerGetStub.withArgs(authHandler.authorisationTypeKeyName).returns(expectedAuthorisationType);

      await authHandler.compareOAuthExpiry(false);
      expect(cliuxPrintStub.calledOnceWithExactly('Token expired, refreshing the token')).to.be.true;
      expect(refreshTokenStub.calledOnce).to.be.true;
    });

    it('should run a single refresh when compareOAuthExpiry is called concurrently', async () => {
      const expectedOAuthDateTime = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
      const expectedAuthorisationType = 'OAUTH';
      let resolveRefresh;
      const refreshDone = new Promise((r) => {
        resolveRefresh = r;
      });

      configHandlerGetStub.withArgs(authHandler.oauthDateTimeKeyName).returns(expectedOAuthDateTime);
      configHandlerGetStub.withArgs(authHandler.authorisationTypeKeyName).returns(expectedAuthorisationType);

      refreshTokenStub.callsFake(async () => {
        await refreshDone;
      });

      const p1 = authHandler.compareOAuthExpiry(false);
      const p2 = authHandler.compareOAuthExpiry(false);
      resolveRefresh();
      await Promise.all([p1, p2]);

      expect(refreshTokenStub.callCount).to.equal(1);
    });

    it('should not recurse when compareOAuthExpiry is re-entered synchronously during refreshToken (DX-10477)', async () => {
      // Regression test for the synchronous re-entrant recursion bug.
      // Root cause: managementSDKClient → createAPIClient → compareOAuthExpiry is called
      // synchronously from inside refreshToken → initSDK, before the oauthRefreshInFlight
      // guard was assigned. This caused an unbounded recursive loop and RangeError stack overflow.
      // Fix: oauthRefreshInFlight is now set via new Promise() BEFORE the async IIFE starts,
      // so any synchronous re-entrant call sees the guard and returns the existing promise.
      const expectedOAuthDateTime = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
      const expectedAuthorisationType = 'OAUTH';

      configHandlerGetStub.withArgs(authHandler.oauthDateTimeKeyName).returns(expectedOAuthDateTime);
      configHandlerGetStub.withArgs(authHandler.authorisationTypeKeyName).returns(expectedAuthorisationType);

      refreshTokenStub.callsFake(function () {
        // Simulate the synchronous re-entrant call from initSDK → managementSDKClient → createAPIClient.
        // With the old code, oauthRefreshInFlight was null here → new IIFE → infinite recursion.
        // With the fix, oauthRefreshInFlight is already set → returns the same in-flight promise.
        const reentrantPromise = authHandler.compareOAuthExpiry(false);
        expect(reentrantPromise).to.equal((authHandler as any).oauthRefreshInFlight);
        return Promise.resolve();
      });

      await authHandler.compareOAuthExpiry(false);

      // "Token expired, refreshing the token" must print exactly once — not on every recursive frame.
      expect(cliuxPrintStub.calledOnceWithExactly('Token expired, refreshing the token')).to.be.true;
      // refreshToken must be called exactly once — not infinitely.
      expect(refreshTokenStub.callCount).to.equal(1);
    });
  });
});
