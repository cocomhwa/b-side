// Connecting the terminal app to the player.
//
// The terminal app uses the same connection layer as VS Code. If VS Code (or
// `bside serve`) is already running it joins that; otherwise it listens itself
// and the Chrome extension connects to it within a few seconds.

import * as readline from 'readline';
import { Translate } from '../../core/i18n';
import { Link } from '../../core/link';
import { PlayerState, Session } from '../../core/protocol';
import { ensureToken } from '../../core/token';

/** An error whose message is already written for the user. */
export class CliError extends Error {
  constructor(
    message: string,
    readonly exitCode = 1,
  ) {
    super(message);
  }
}

export interface Context {
  t: Translate;
  port: number;
}

export function createLink(port: number): Link {
  return new Link({ port, getToken: () => ensureToken() });
}

/** Why the connection cannot be used, as a sentence; null when it is fine or still coming up. */
export function linkProblem(session: Session, { t, port }: Context): string | null {
  if (session.link !== 'error') return null;
  return session.error === 'port_in_use'
    ? t('Port {0} is being used by another program. Choose another with --port, and set the same one in the Chrome extension\'s popup.', port)
    : t('Port {0} could not be opened. Choose another with --port, and set the same one in the Chrome extension\'s popup.', port);
}

/** Asks on the terminal whether to approve the Chrome extension. */
export function askApproval(code: string, t: Translate): Promise<boolean> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    return Promise.reject(new CliError(t('The Chrome extension has to be approved first. Run "bside" in a terminal and approve it there.'), 2));
  }
  const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
  const question = t('A Chrome extension wants to connect to B-Side. Allow it only if the Chrome extension icon shows the code {0}.', code);
  return new Promise((resolve) => {
    prompt.question(`${question}\n${t('Allow? [y/N]')} `, (answer) => {
      prompt.close();
      resolve(/^(y|yes|ㅛ)$/i.test(answer.trim()));
    });
  });
}

/**
 * Resolves with the player once it is reachable. Approval of the Chrome
 * extension, if it is needed, is asked for on the terminal.
 */
/** How long a one-shot command waits for the player. (BSIDE_WAIT_MS shortens it for tests.) */
const WAIT_MS = Number(process.env.BSIDE_WAIT_MS) > 0 ? Number(process.env.BSIDE_WAIT_MS) : 8000;

export function waitForPlayer(link: Link, context: Context, timeoutMs = WAIT_MS): Promise<PlayerState> {
  const { t } = context;
  return new Promise((resolve, reject) => {
    let asking = false;
    let done = false;

    const finish = (action: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      link.off('session', check);
      action();
    };

    const check = (session: Session) => {
      if (done) return;
      if (session.link === 'connected' && session.player) {
        const player = session.player;
        finish(() => resolve(player));
        return;
      }
      const problem = linkProblem(session, context);
      if (problem) {
        finish(() => reject(new CliError(problem)));
        return;
      }
      if (session.link === 'pairing' && session.pairingCode && !asking) {
        asking = true;
        clearTimeout(timer);
        askApproval(session.pairingCode, t).then(
          (allow) => {
            link.respondPairing(allow);
            if (!allow) finish(() => reject(new CliError(t('The connection was not approved.'))));
            else timer = setTimeout(onTimeout, timeoutMs);
          },
          (error: Error) => finish(() => reject(error)),
        );
      }
    };

    const onTimeout = () => {
      const session = link.session;
      const message =
        session.link === 'connected'
          ? t('Connected to Chrome, but no YouTube Music window was found. Reload the YouTube Music window.')
          : t('Could not reach YouTube Music. Open YouTube Music in Chrome and check that the B-Side Bridge extension is on.');
      finish(() => reject(new CliError(message)));
    };

    let timer = setTimeout(onTimeout, timeoutMs);
    link.on('session', check);
    check(link.session);
  });
}

/** Waits until `ready` holds for the player's state, or the time is up; resolves with the latest state. */
export function settle(link: Link, ready: (player: PlayerState) => boolean, timeoutMs = 1500): Promise<PlayerState | null> {
  return new Promise((resolve) => {
    const current = () => link.session.player;
    const check = () => {
      const player = current();
      if (player && ready(player)) finish();
    };
    const finish = () => {
      clearTimeout(timer);
      link.off('session', check);
      link.off('progress', check);
      resolve(current());
    };
    const timer = setTimeout(finish, timeoutMs);
    link.on('session', check);
    link.on('progress', check);
  });
}
