import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { desktopAdapter } from '../tauri.mjs';
import { copyNsis } from './nsis.mjs';
import { verifyProducts } from './products.mjs';
import { resolveSigning, signingOverride, signProducts } from '../signing/build.mjs';

export const tauriAdapter = desktopAdapter({
  id: 'windows-tauri',
  label: 'Windows / Tauri 2',
  platform: 'windows',
  expectedPlatform: 'win32',

  async workspace() {
    // MSVC build scripts need a short path even on long-path-enabled Windows.
    return fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'runner-tauri-'));
  },

  async preflight({ root, config, signal, stage }) {
    if (config?.windowsSigning) {
      stage('Resolving Windows signing', 'Checking the selected CurrentUser certificate and signing tools; Ctrl+C cancels.');
    }
    return resolveSigning(root, config?.windowsSigning, signal);
  },

  async packaging({ root, backend, frontend, cargoOutput, environment, preflight: signing, env, signal, stage }) {
    await copyNsis(environment, cargoOutput, root, signal);
    return {
      // A relative path selects embedded frontend assets instead of a runtime URL.
      frontendDist: path.relative(backend, frontend).split(path.sep).join('/'),
      bundle: { active: true, targets: ['nsis'], useLocalToolsDir: true, windows: signingOverride(signing) },
      args: ['--bundles', 'nsis', '--ci'],
      env: signing ? { ...env, TAURI_WINDOWS_SIGNTOOL_PATH: signing.signtool } : env,
      async verify(release, output, identity, workspace) {
        const nsis = path.join(release, 'bundle/nsis');
        const installers = (await fs.readdir(nsis)).filter(name => name.endsWith('-setup.exe'));
        if (installers.length !== 1) throw new Error('Expected one newly generated NSIS installer in the selected target output.');
        const executable = identity.binary + '.exe';
        await fs.mkdir(output);
        await fs.copyFile(path.join(release, executable), path.join(output, executable), fs.constants.COPYFILE_EXCL);
        await fs.copyFile(path.join(nsis, installers[0]), path.join(output, installers[0]), fs.constants.COPYFILE_EXCL);
        let evidence = { status: 'unsigned', publicCaTrust: 'not-applicable' };
        if (signing) {
          stage('Signing and verifying Windows products', 'Verifying EXE, NSIS installer and embedded application signatures and RFC 3161 timestamps; Ctrl+C cancels.', 'verify');
          evidence = await signProducts(output, signing, executable, installers[0], signal, workspace);
        }
        stage('Verifying native products', 'Checking architecture, identity, integrity and stable inputs. Windows signing: '
          + evidence.status + '. Installation and GUI execution are unverified.', 'verify');
        return verifyProducts(output, { ...identity, signatureStatus: evidence.status, signing: evidence });
      },
    };
  },
});
