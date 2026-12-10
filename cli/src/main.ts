// `bside`: B-Side in the terminal.
//
//   bside            the full-screen player
//   bside next       one-shot commands (see `bside help`)

import { LanguageChoice, translate, Translate } from '../../core/i18n';
import { Session } from '../../core/protocol';
import { watchToken } from '../../core/token';
import { version } from '../package.json';
import { artMode } from './art';
import { askApproval, CliError, createLink, linkProblem } from './client';
import { CommandContext, isCommand, runCommand, statusLine } from './commands';
import { loadConfig, resolveLanguage, resolvePort, saveConfig, terminalLanguage } from './config';
import { paint as makePaint } from './text';
import { runTui } from './tui';
import { runUpdate } from './updateCommand';

interface Flags {
  lang?: string;
  port?: string;
  format?: string;
  filter?: string;
  json: boolean;
  check: boolean;
  mouse: boolean;
  art?: string;
  withVscode: boolean;
  keepPlaying: boolean;
  color: boolean;
  help: boolean;
  version: boolean;
}

/** Splits the arguments into flags (anywhere on the line) and the rest. */
function parseArgs(argv: string[]): { flags: Flags; rest: string[]; unknown: string | null } {
  const flags: Flags = { json: false, check: false, mouse: true, withVscode: false, keepPlaying: false, color: true, help: false, version: false };
  const rest: string[] = [];
  let unknown: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => argv[++i];
    if (arg === '--') {
      rest.push(...argv.slice(i + 1));
      break;
    } else if (arg === '--lang') flags.lang = value();
    else if (arg.startsWith('--lang=')) flags.lang = arg.slice(7);
    else if (arg === '--port') flags.port = value();
    else if (arg.startsWith('--port=')) flags.port = arg.slice(7);
    else if (arg === '--format') flags.format = value() ?? '';
    else if (arg.startsWith('--format=')) flags.format = arg.slice(9);
    else if (arg === '--filter') flags.filter = value() ?? '';
    else if (arg.startsWith('--filter=')) flags.filter = arg.slice(9);
    else if (arg === '--json') flags.json = true;
    else if (arg === '--check') flags.check = true;
    else if (arg === '--no-mouse') flags.mouse = false;
    else if (arg === '--art') flags.art = value() ?? '';
    else if (arg.startsWith('--art=')) flags.art = arg.slice(6);
    else if (arg === '--with-vscode') flags.withVscode = true;
    else if (arg === '--keep-playing') flags.keepPlaying = true;
    else if (arg === '--no-color') flags.color = false;
    else if (arg === '-h' || arg === '--help') flags.help = true;
    else if (arg === '-v' || arg === '--version') flags.version = true;
    // "-10" and "+5" are values (bside seek -10), not flags.
    else if (arg.startsWith('-') && !/^-\d/.test(arg) && rest.length === 0) unknown = unknown ?? arg;
    else rest.push(arg);
  }
  return { flags, rest, unknown };
}

function helpText(t: Translate): string {
  const commands: Array<[string, string]> = [
    ['bside', t('Open the full-screen player')],
    ['bside status', t('Show what is playing')],
    ['bside toggle | play | pause', t('Play or pause')],
    ['bside next | prev', t('Skip to the next or previous song')],
    ['bside seek <time>', t('Jump to a time (90, 1:30) or by an amount (+10, -10)')],
    ['bside volume [0-100 | +5 | -5]', t('Show or change the volume')],
    ['bside mute | like | shuffle | repeat', t('Toggle mute, like, shuffle or the repeat mode')],
    ['bside queue', t('List the songs that come next')],
    ['bside jump <number>', t('Play a song from that list')],
    ['bside playlists', t('List your playlists')],
    ['bside playlist <number>', t('List the songs of a playlist from that list')],
    ['bside playlist <number> play', t('Play that whole playlist')],
    ['bside playlist <number> <song>', t('Play one song of it')],
    ['bside search <words>', t('Search songs, videos, albums, playlists and artists')],
    ['bside search --filter <name> <words>', t('Search with one of YouTube Music\'s filters')],
    ['bside play <number>', t('Play a search result')],
    ['bside add <number>', t('Play a search result next (songs only)')],
    ['bside lyrics', t('Show the lyrics of the song that is playing')],
    ['bside save [number]', t('List the playlists the playing song can go into, or add it to one')],
    ['bside clear', t('Take every waiting song out of the queue')],
    ['bside autoplay [on | off]', t('Show or set whether similar songs follow the queue')],
    ['bside serve', t('Stay connected in the background so commands answer at once')],
    ['bside lang [auto | en | ko]', t('Show or choose the language')],
    ['bside update', t('Update B-Side: this program, the VS Code extension and the Chrome extension')],
    ['bside update --check', t('Only say whether a newer version exists')],
  ];
  const options: Array<[string, string]> = [
    ['--json', t('Print machine-readable JSON')],
    ['--format <text>', t('For status: your own line, e.g. "{icon} {title} — {artist}"')],
    ['--port <number>', t('Port to use (default 47821)')],
    ['--lang <en | ko>', t('Language for this run')],
    ['--no-color', t('No colours')],
    ['--no-mouse', t('Full-screen player: do not take mouse clicks')],
    ['--art <on | off>', t('Full-screen player: show the cover picture (on by default in iTerm2, WezTerm, kitty, Ghostty and Rex)')],
  ];
  const column = (rows: Array<[string, string]>) => rows.map(([left, right]) => `  ${left.padEnd(40)} ${right}`).join('\n');
  return [
    t('B-Side: control YouTube Music from the terminal.'),
    '',
    t('Commands'),
    column(commands),
    '',
    t('Options'),
    column(options),
    '',
    t('Placeholders for --format: {0}', '{title} {artist} {album} {state} {icon} {position} {duration} {volume} {liked} {repeat}'),
  ].join('\n');
}

/** `bside serve`: keep the connection open so one-shot commands and status lines answer immediately. */
async function serve(port: number, t: Translate, paint: ReturnType<typeof makePaint>): Promise<number> {
  let link = createLink(port);
  let lastLine = '';
  let asked: string | null = null;
  const context = { t, port };

  const say = (line: string) => {
    if (line === lastLine) return;
    lastLine = line;
    process.stdout.write(line + '\n');
  };

  const onSession = (session: Session) => {
    const problem = linkProblem(session, context);
    if (problem) return say(paint.red(problem));
    if (session.link === 'pairing' && session.pairingCode) {
      if (asked === session.pairingCode) return;
      asked = session.pairingCode;
      const code = session.pairingCode;
      if (!process.stdin.isTTY) {
        // Nobody can answer here; any other B-Side front end can approve it.
        return say(t('Waiting for approval of code {0}: run "bside" in a terminal, or open VS Code, and allow it there.', code));
      }
      void askApproval(code, t).then(
        (allow) => link.respondPairing(allow),
        () => undefined,
      );
      return;
    }
    asked = null;
    if (session.link === 'waiting' || session.link === 'starting') return say(paint.dim(t('Waiting for YouTube Music…')));
    if (session.link === 'connected' && !session.player) return say(paint.dim(t('Connected to Chrome; waiting for a YouTube Music window…')));
    if (session.player) {
      const track = session.player.track;
      say(track ? `${session.player.playing ? '▶' : '‖'} ${track.title}${track.artist ? ` — ${track.artist}` : ''}` : statusLine(session.player, { t, paint }));
    }
  };

  const attach = () => {
    link.on('session', onSession);
    link.start();
    onSession(link.session);
  };

  say(t('B-Side is running on port {0}. Press Ctrl+C to stop.', port));
  attach();
  const stopWatching = watchToken(() => {
    link.dispose();
    link = createLink(port);
    attach();
  });

  await new Promise<void>((resolve) => {
    process.once('SIGINT', resolve);
    process.once('SIGTERM', resolve);
  });
  stopWatching();
  link.dispose();
  return 0;
}

function language(args: string[], t: Translate, out: (line: string) => void): number {
  const names = { en: 'English', ko: '한국어' };
  const choice = args[0];
  if (choice === undefined) {
    const saved: LanguageChoice = loadConfig().language ?? 'auto';
    out(saved === 'auto' ? t('auto (the terminal\'s language: {0})', names[terminalLanguage()]) : names[saved]);
    return 0;
  }
  if (choice !== 'auto' && choice !== 'en' && choice !== 'ko') {
    process.stderr.write(t('Choose one of: auto, en, ko') + '\n');
    return 2;
  }
  saveConfig({ language: choice });
  // Answer in the language just chosen.
  const now = resolveLanguage(undefined);
  const answer = (t: Translate) => t('Language: {0}', choice === 'auto' ? t('auto (the terminal\'s language: {0})', names[terminalLanguage()]) : names[choice]);
  out(answer((message, ...values) => translate(now, message, ...values)));
  return 0;
}

async function main(): Promise<number> {
  const { flags, rest, unknown } = parseArgs(process.argv.slice(2));
  const lang = resolveLanguage(flags.lang);
  const t: Translate = (message, ...args) => translate(lang, message, ...args);
  const out = (line: string) => process.stdout.write(line + '\n');
  const colored = flags.color && !process.env.NO_COLOR && !!process.stdout.isTTY;
  const paint = makePaint(colored);

  if (flags.version) {
    out(version);
    return 0;
  }
  if (unknown) {
    process.stderr.write(t('Unknown option: {0}', unknown) + '\n' + t('See: bside help') + '\n');
    return 2;
  }
  const [command, ...args] = rest;
  if (flags.help || command === 'help') {
    out(helpText(t));
    return 0;
  }
  if (flags.lang !== undefined && flags.lang !== 'en' && flags.lang !== 'ko') {
    process.stderr.write(t('Choose one of: en, ko') + '\n');
    return 2;
  }
  if (flags.port !== undefined && String(resolvePort(flags.port)) !== flags.port) {
    process.stderr.write(t('The port must be a number from 1024 to 65535.') + '\n');
    return 2;
  }
  const port = resolvePort(flags.port);

  if (command === 'lang') return language(args, t, out);
  if (command === 'serve') return serve(port, t, paint);
  if (command === 'update') return runUpdate(version, port, t, out, flags);

  if (command === undefined) {
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      out(helpText(t));
      return 0;
    }
    const mouse = flags.mouse && process.env.BSIDE_MOUSE !== '0';
    return runTui({ port, t, paint, mouse, art: artMode(flags.art ?? process.env.BSIDE_ART, process.env) });
  }

  if (!isCommand(command)) {
    process.stderr.write(t('Unknown command: {0}', command) + '\n' + t('See: bside help') + '\n');
    return 2;
  }

  const link = createLink(port);
  const context: CommandContext = { link, t, port, paint, json: flags.json, format: flags.format, filter: flags.filter, out };
  try {
    link.start();
    await runCommand(command, context, args);
    return 0;
  } finally {
    link.dispose();
  }
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    if (error instanceof CliError) {
      process.stderr.write(error.message + '\n');
      process.exit(error.exitCode);
    }
    process.stderr.write(String((error as Error)?.stack ?? error) + '\n');
    process.exit(1);
  },
);
