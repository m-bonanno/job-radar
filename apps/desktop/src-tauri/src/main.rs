// Job Radar's desktop app (#113): a small shell around the one-file server (scripts/bundle-server.ts). It runs the
// server with the Node binary shipped beside it (nothing to install), keeps the person's files in the app-data folder
// (JOB_RADAR_HOME: .env, data/, private/, models/), shows the page in a window of its own and lives in the tray:
// «Apri Job Radar», «Avvia con il computer», «Esci». Closing the window hides it: the server goes on searching and
// sending alerts until «Esci». The window shows only the app's own page (the one a phone opens too): other sites open
// in the browser, files the page downloads go to the Downloads folder. It updates itself when Stato's «Aggiorna ora»
// asks (the server passes the ask on): the newest release's package, checked against the project's signing key, then
// the app starts again. Only then does the shell itself ask anything of the internet (GitHub); the server's own
// requests are in docs/privacy.md. The page may show the computer's notifications, when the person turns them on.

// No console window on Windows
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use tauri::ipc::CapabilityBuilder;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::webview::{DownloadEvent, NewWindowResponse};
use tauri::window::Color;
use tauri::{
    AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Window, WindowEvent, Wry,
};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_updater::UpdaterExt;

/// Given to the app when the computer starts it: then the page doesn't open by itself
const AUTOSTART_ARG: &str = "--autostart";
/// The server's port when the .env doesn't set PORT (as config.ts)
const DEFAULT_PORT: u16 = 4317;
/// The app's .env, written in its folder the first time when there is none (#163): the advanced settings, all off,
/// each explained, so «Apri la cartella dei dati» in Impostazioni leads to something readable. Italian: the person
/// edits it
const ENV_TEMPLATE: &str = "\
# Impostazioni avanzate di Job Radar.
# Le righe che iniziano con # sono spente. Per accenderne una togli il # davanti,
# scrivi il valore dopo =, salva il file e riavvia Job Radar (Impostazioni →
# App sul computer → Spegni Job Radar, poi riaprilo).
# Guida completa (in inglese): https://github.com/m-bonanno/job-radar/blob/main/docs/install.md

# --- Dal telefono, sullo stesso Wi-Fi ---
# Apre Job Radar agli altri dispositivi della rete di casa. Serve anche una
# password, di almeno 10 caratteri: il telefono la chiede la prima volta.
#HOST=0.0.0.0
#UI_PASSWORD=

# --- Più persone in casa, ognuna con il suo profilo ---
# La pagina chiede «Chi sei?»; le persone si aggiungono in Impostazioni → Persone.
#AUTH_MODE=household

# --- Un'altra porta, se la 4317 è già usata da un altro programma ---
#PORT=4318

# --- Il controllo degli aggiornamenti ---
# Una volta al giorno Job Radar chiede a GitHub il numero dell'ultima versione.
#UPDATE_CHECK=false
";
/// How long the page may take to answer: the first start makes the database
const READY_TIMEOUT: Duration = Duration::from_secs(90);
/// A server that stops after running this long is started again; sooner, something in its settings is wrong
const RESTART_AFTER: Duration = Duration::from_secs(60);
/// How long the server has to stop by itself when the app quits
const STOP_TIMEOUT: Duration = Duration::from_secs(5);
/// Above this size the server's log starts afresh, the old one kept as server.log.1
const LOG_MAX_BYTES: u64 = 5 * 1024 * 1024;
/// The person's environment doesn't reach the server for these: the .env in the app-data folder decides
const NOT_INHERITED: [&str; 15] = [
    "PORT", "HOST", "NODE_ENV", "NODE_OPTIONS", "WEB_DIST", "DATA_DIR", "PRIVATE_DIR", "MODELS_DIR", "APP_VERSION",
    "JOB_RADAR_HOME", "JOB_RADAR_PACKAGE", "JOB_RADAR_UPDATER", "JOB_RADAR_LOCAL_TOKEN", "JOB_RADAR_RESTORE",
    "JOB_RADAR_AI",
];
/// The project's releases, for «Scarica la versione precedente», and its new issue with the bug form, for «Segnala il
/// problema» (#163): pages opened in the browser when the person presses the button
const RELEASES_URL: &str = "https://github.com/m-bonanno/job-radar/releases";
const NEW_ISSUE_URL: &str = "https://github.com/m-bonanno/job-radar/issues/new";
/// How a line of the server's output asks the shell for something (updates.ts): such lines don't go to the log
const ASK_MARK: &[u8] = b"@job-radar-shell ";
/// How often the page hears how far the download is, in percent
const PROGRESS_STEP: u64 = 5;
/// The Node binary shipped beside the app (externalBin in tauri.conf.json, .exe on Windows). It has the app's own name:
/// the .deb puts it in /usr/bin, where a plain `node` would clash with the system's Node
const NODE_BINARY: &str = "job-radar-node";
/// The app's window: there is one, and closing it only hides it
const WINDOW: &str = "main";
/// The small window that says «Si sta avviando…» while the server starts, when the window was asked for (#163): the
/// app's own page (splash/, tauri.conf.json's frontendDist), closed once the page's window is made or the start fails
const STARTING: &str = "starting";
const STARTING_SIZE: (f64, f64) = (360.0, 220.0);
/// Its page's own background (splash/index.html): on Windows the window is there a second before the page, white otherwise
const STARTING_COLOR: Color = Color(0x11, 0x11, 0x11, 0xff);
/// Its size the first time it opens, and the smallest it gets (the page fits a phone's screen too)
const WINDOW_SIZE: (f64, f64) = (1200.0, 800.0);
const WINDOW_MIN: (f64, f64) = (380.0, 480.0);
/// Left in the app's config folder when an update starts the app again with its window open: the window opens again,
/// also when the computer had started the app
const REOPEN_MARK: &str = "reopen-window";
/// Left in the app's config folder once the first close of the window was explained (explain_first_close)
const CLOSE_NOTE_MARK: &str = "close-explained";
/// What the page in the window may ask of the shell, and nothing more: its header is the window's title bar, so it
/// moves the window (Tauri's drag region, a double click maximises or restores it) and, on Windows and Linux, has the
/// buttons to minimise, maximise or restore and close it (closing hides it, as ever). It may also show the computer's
/// notifications (#262): the page's own `Notification`, which the notification plugin's script makes the system's
const WINDOW_PERMISSIONS: [&str; 11] = [
    "core:window:allow-start-dragging",
    "core:window:allow-internal-toggle-maximize",
    "core:window:allow-minimize",
    "core:window:allow-toggle-maximize",
    "core:window:allow-is-maximized",
    "core:window:allow-close",
    // Ctrl/Cmd + and − (and the wheel with Ctrl) enlarge the text: on a Mac and on Linux Tauri does it from the page
    "core:webview:allow-set-webview-zoom",
    // «Stampa o salva in PDF»: on a Mac Tauri makes the page's `window.print` a request to the shell
    "core:webview:allow-print",
    // «Notifiche sul computer», turned on in the page's bell: asking whether they may show, and showing one
    "notification:allow-is-permission-granted",
    "notification:allow-request-permission",
    "notification:allow-notify",
];
/// Where the Mac's three buttons sit, over the page's header (60 pixels high): the page leaves them room
#[cfg(target_os = "macos")]
const TRAFFIC_LIGHTS: (f64, f64) = (18.0, 24.0);

/// The tray's «Avvia con il computer», ticked or not as the app starts with the computer (set_autostart)
struct AutostartItem(CheckMenuItem<Wry>);

/// The server process and what the shell knows of it
struct Server {
    child: Mutex<Option<Child>>,
    /// The server's input: how an update goes, a line at a time (updates.ts); dropping it tells the server to stop
    /// (index.ts)
    input: Mutex<Option<ChildStdin>>,
    /// Set when the app quits: the server stopping then is expected
    quitting: AtomicBool,
    /// Set when the page asked for the server to start again (a setting of the .env changed, #163): it stopping then
    /// is expected, and it starts again at once
    restarting: AtomicBool,
    /// Set once the page answered: from then on the tray and a second launch open it
    ready: AtomicBool,
    /// Set while an update is under way: a second ask waits for it
    updating: AtomicBool,
    /// Set while the window is being made: a second «Apri» waits for it
    opening: AtomicBool,
    /// Set when the window was asked for before the server answered (the tray, a second launch): opened once it does
    wanted: AtomicBool,
    /// Why the server couldn't open its database, as it said before stopping (connection.ts, #163)
    failure: Mutex<Option<Failure>>,
    /// The copy of the database the person chose to put back: the next start gets it (JOB_RADAR_RESTORE), once
    restore: Mutex<Option<String>>,
    /// This launch's secret (#168): the server lets in without a password only the window that shows it, not the other
    /// accounts of the computer, which reach 127.0.0.1 too. It reaches the server in its environment, which only this
    /// account can read, never on a command line
    token: String,
    home: PathBuf,
    log: PathBuf,
    /// Where the page is, from the .env: http://<host>:<port>/
    host: String,
    port: u16,
}

impl Server {
    fn url(&self) -> String {
        format!("http://{}:{}/", self.host, self.port)
    }
}

/// A new secret for this launch (#168): 32 bytes from the system's random numbers, in hex
fn launch_token() -> String {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).expect("the system's random numbers");
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// The address the window opens: the page with the launch's secret (#168). The server puts the secret in a cookie and
/// sends the window on to the page without it, so it stays out of the address bar
fn window_start(page: &Url, token: &str) -> Url {
    let mut start = page.clone();
    start.query_pairs_mut().append_pair("local", token);
    start
}

/// The value of KEY in a .env file, as the server reads it (the last line wins; between its quotes when it has them, else
/// without the spaces around it and a note after a #)
fn env_value(text: &str, key: &str) -> Option<String> {
    text.lines()
        .filter_map(|line| {
            let line = line.trim();
            let line = line.strip_prefix("export ").unwrap_or(line);
            let (k, v) = line.split_once('=')?;
            let v = v.trim();
            let quoted = ['"', '\'', '`'].into_iter().find_map(|q| v.strip_prefix(q)?.split_once(q));
            let v = quoted.map_or_else(|| v.split('#').next().unwrap_or(v), |(inside, _)| inside);
            (k.trim() == key).then(|| v.trim().to_string())
        })
        .last()
        .filter(|v| !v.is_empty())
}

/// PORT from the .env, else 4317
fn page_port(env: &str) -> u16 {
    env_value(env, "PORT").and_then(|p| p.parse::<u16>().ok()).filter(|p| *p > 0).unwrap_or(DEFAULT_PORT)
}

/// Where the browser finds the page: this computer, unless HOST in the .env names one address of it
fn page_host(env: &str) -> String {
    match env_value(env, "HOST") {
        Some(h) if !matches!(h.as_str(), "0.0.0.0" | "::" | "localhost") && !h.contains(':') => h,
        _ => Ipv4Addr::LOCALHOST.to_string(),
    }
}

/// The last `n` lines with something in them, each cut to 200 characters: for a message
fn last_lines(text: &str, n: usize) -> String {
    let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    lines[lines.len().saturating_sub(n)..]
        .iter()
        .map(|l| l.chars().take(200).collect::<String>())
        .collect::<Vec<_>>()
        .join("\n")
}

/// What the server wrote to its log since `from`, its last lines
fn log_tail(path: &Path, from: u64) -> String {
    let mut bytes = Vec::new();
    if let Ok(mut file) = File::open(path) {
        let _ = file.seek(SeekFrom::Start(from));
        let _ = file.read_to_end(&mut bytes);
    }
    last_lines(&String::from_utf8_lossy(&bytes), 12)
}

/// The server's log, opened to add to it (started afresh when too big), and where this start begins in it
fn open_log(path: &Path) -> std::io::Result<(File, u64)> {
    if fs::metadata(path).map(|m| m.len() > LOG_MAX_BYTES).unwrap_or(false) {
        let _ = fs::rename(path, path.with_extension("log.1"));
    }
    let file = OpenOptions::new().create(true).append(true).open(path)?;
    let from = file.metadata()?.len();
    Ok((file, from))
}

/// Where the Node binary is: beside the app
fn node_path() -> Result<PathBuf, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let node = exe.with_file_name(format!("{NODE_BINARY}{}", std::env::consts::EXE_SUFFIX));
    if node.is_file() { Ok(node) } else { Err(format!("manca {}", node.display())) }
}

/// Starts the server; returns where its lines begin in the log
fn start_server(app: &AppHandle, server: &Server) -> Result<u64, String> {
    let node = node_path()?;
    let script = app.path().resource_dir().map_err(|e| e.to_string())?.join("server").join("job-radar.mjs");
    let (log, from) = open_log(&server.log).map_err(|e| format!("{}: {e}", server.log.display()))?;
    let errors = log.try_clone().map_err(|e| e.to_string())?;
    let mut command = Command::new(&node);
    for key in NOT_INHERITED {
        command.env_remove(key);
    }
    command
        .arg(&script)
        .current_dir(&server.home)
        .env("JOB_RADAR_HOME", &server.home)
        .env("JOB_RADAR_PACKAGE", "desktop")
        // The server may offer «Aggiorna ora»: this shell does it
        .env("JOB_RADAR_UPDATER", "1")
        // Only this shell's window counts as this computer (#168)
        .env("JOB_RADAR_LOCAL_TOKEN", &server.token)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::from(errors));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW: no black window for the server
        command.creation_flags(0x0800_0000);
    }
    // The copy the person chose after a failed start, for this start only (connection.ts puts it back)
    if let Some(copy) = server.restore.lock().unwrap().take() {
        command.env("JOB_RADAR_RESTORE", copy);
    }
    *server.failure.lock().unwrap() = None;
    let mut child = command.spawn().map_err(|e| format!("{}: {e}", node.display()))?;
    if let Some(output) = child.stdout.take() {
        relay(app.clone(), output, log);
    }
    *server.input.lock().unwrap() = child.stdin.take();
    *server.child.lock().unwrap() = Some(child);
    // Impostazioni shows whether the app starts with the computer (desktop.ts)
    tell_autostart(app, server);
    Ok(from)
}

/// What a line of the server's output asks of the shell: «Aggiorna ora» (updates.ts), and Impostazioni's «Avvia con
/// il computer» and «Spegni Job Radar» (#163, desktop.ts)
#[derive(Debug, PartialEq)]
enum Ask {
    Update,
    Autostart(bool),
    Quit,
    /// Start the server again: Impostazioni changed its .env («Dal telefono»)
    Restart,
    Open(Folder),
    /// Why its database couldn't be opened, said before it stops (#163)
    Failed(Failure),
    /// From a newer server: nothing to do
    Unknown,
}

/// Why the server couldn't open its database at the start (failureLine in connection.ts, #163)
#[derive(Debug, PartialEq, Clone)]
enum Failure {
    /// The file can't be read: the newest copy that can (its file name in data/backups) and when it was made, in
    /// Italian, if there is one
    Damaged(Option<(String, String)>),
    /// A step of this version's schema failed: the version it replaced, if known
    Migration(Option<String>),
    /// The data folder can't be written: the disk is full, or the folder can't be changed
    Disk,
}

/// A file or version name as the server writes them: letters, digits, `.`, `_`, `+` and `-`, not too long
fn plain_name(name: &str, max: usize) -> bool {
    !name.is_empty()
        && name.len() <= max
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '+' | '-'))
}

/// The failure in the words after `failed`: "damaged", "damaged <copy> <when>", "migration", "migration <version>",
/// "disk"; None for anything else
fn failure_of(words: &str) -> Option<Failure> {
    let (kind, rest) = words.split_once(' ').unwrap_or((words, ""));
    let rest = rest.trim();
    match kind {
        "damaged" if rest.is_empty() => Some(Failure::Damaged(None)),
        "damaged" => {
            let (copy, when) = rest.split_once(' ')?;
            let copy_name = copy.starts_with("job-radar-") && copy.ends_with(".db") && plain_name(copy, 100);
            copy_name.then(|| Failure::Damaged(Some((copy.to_string(), when.trim().chars().take(60).collect()))))
        }
        "migration" if rest.is_empty() => Some(Failure::Migration(None)),
        "migration" => plain_name(rest, 40).then(|| Failure::Migration(Some(rest.to_string()))),
        "disk" if rest.is_empty() => Some(Failure::Disk),
        _ => None,
    }
}

/// The app's folders the page may have shown (DesktopFolder in shared/types.ts)
#[derive(Debug, PartialEq)]
enum Folder {
    /// Its own: the .env, data/, private/, models/
    Data,
    /// The database's copies, data/backups
    Backups,
}

/// The ask on a line of the server's output; None for a line of its log
fn ask_of(line: &[u8]) -> Option<Ask> {
    let ask = line.strip_prefix(ASK_MARK)?.trim_ascii();
    if let Some(words) = ask.strip_prefix(b"failed ") {
        return Some(std::str::from_utf8(words).ok().and_then(failure_of).map_or(Ask::Unknown, Ask::Failed));
    }
    Some(match ask {
        b"update" => Ask::Update,
        b"autostart on" => Ask::Autostart(true),
        b"autostart off" => Ask::Autostart(false),
        b"quit" => Ask::Quit,
        b"restart" => Ask::Restart,
        b"open data" => Ask::Open(Folder::Data),
        b"open backups" => Ask::Open(Folder::Backups),
        _ => Ask::Unknown,
    })
}

/// Copies the server's output to its log, a line at a time, and does what the lines starting with ASK_MARK ask
fn relay(app: AppHandle, output: ChildStdout, mut log: File) {
    thread::spawn(move || {
        let mut reader = BufReader::new(output);
        let mut line = Vec::new();
        loop {
            line.clear();
            match reader.read_until(b'\n', &mut line) {
                Ok(0) | Err(_) => return,
                Ok(_) => {}
            }
            match ask_of(&line) {
                Some(Ask::Update) => {
                    let app = app.clone();
                    tauri::async_runtime::spawn(async move { update(app).await });
                }
                Some(Ask::Autostart(on)) => set_autostart(&app, on),
                // On a thread of its own: stopping the server waits for it, and this thread reads what it writes
                Some(Ask::Quit) => {
                    let app = app.clone();
                    thread::spawn(move || quit_app(&app));
                }
                // On a thread of its own, as quitting: stopping the server waits for it
                Some(Ask::Restart) => {
                    let app = app.clone();
                    thread::spawn(move || restart_server(&app));
                }
                Some(Ask::Open(folder)) => open_folder(&app, &folder),
                Some(Ask::Failed(failure)) => {
                    if let Some(server) = app.try_state::<Server>() {
                        *server.failure.lock().unwrap() = Some(failure);
                    }
                }
                Some(Ask::Unknown) => {}
                None => {
                    let _ = log.write_all(&line);
                }
            }
        }
    });
}

/// A line for the server: how the update goes (updates.ts reads it)
fn tell(server: &Server, line: &str) {
    if let Some(input) = server.input.lock().unwrap().as_mut() {
        let _ = input.write_all(format!("{line}\n").as_bytes()).and_then(|_| input.flush());
    }
}

/// Tells the server (Impostazioni) and the tray's tick whether the app starts with the computer
fn tell_autostart(app: &AppHandle, server: &Server) {
    let on = app.autolaunch().is_enabled().unwrap_or(false);
    if let Some(item) = app.try_state::<AutostartItem>() {
        let _ = item.0.set_checked(on);
    }
    tell(server, if on { "autostart on" } else { "autostart off" });
}

/// Starts with the computer, or not: from the tray or from Impostazioni. The choice stays (setup)
fn set_autostart(app: &AppHandle, on: bool) {
    let launcher = app.autolaunch();
    let _ = if on { launcher.enable() } else { launcher.disable() };
    if let Some(server) = app.try_state::<Server>() {
        tell_autostart(app, &server);
    }
}

/// The .env with every advanced setting off and explained (ENV_TEMPLATE), when the app's folder has none: private to
/// this account, as the passwords written in it will be
fn write_env_template(path: &Path) {
    if path.exists() {
        return;
    }
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    if let Ok(mut file) = options.open(path) {
        let _ = file.write_all(ENV_TEMPLATE.as_bytes());
    }
}

/// Shows one of the app's folders in the system's file manager: its own with the .env picked out, or the copies of
/// the database (its data folder before the first copy)
fn open_folder(app: &AppHandle, folder: &Folder) {
    let Some(server) = app.try_state::<Server>() else { return };
    let opener = app.opener();
    let env = server.home.join(".env");
    let _ = match folder {
        Folder::Data if env.exists() => opener.reveal_item_in_dir(&env),
        Folder::Data => opener.open_path(server.home.to_string_lossy(), None::<&str>),
        Folder::Backups => {
            let data = server.home.join("data");
            let copies = data.join("backups");
            opener.open_path(if copies.is_dir() { copies } else { data }.to_string_lossy(), None::<&str>)
        }
    };
}

/// «Esci» in the tray, «Spegni Job Radar» in Impostazioni: the server stops, then the app
fn quit_app(app: &AppHandle) {
    if let Some(server) = app.try_state::<Server>() {
        stop_server(&server);
    }
    app.exit(0);
}

/// An error on one line, for the page
fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(300).collect()
}

/// The variables to change so that nothing points into an AppImage's folder (`appdir`) any more, from `vars`: a
/// path list keeps its other entries (`Some`), a variable left with none is removed (`None`); the others don't change
/// and aren't listed. The image's start scripts (linuxdeploy's `AppRun.wrapped` and its GTK hook) point
/// LD_LIBRARY_PATH, PATH, the GTK and GIO modules, APPDIR… into it (#258)
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn outside_image(
    vars: impl IntoIterator<Item = (std::ffi::OsString, std::ffi::OsString)>,
    appdir: &Path,
) -> Vec<(std::ffi::OsString, Option<String>)> {
    let Some(dir) = appdir.to_str().map(|d| d.trim_end_matches('/')).filter(|d| !d.is_empty()) else {
        return Vec::new();
    };
    let inside = |entry: &str| entry == dir || entry.starts_with(&format!("{dir}/"));
    vars.into_iter()
        .filter_map(|(key, value)| {
            let value = value.to_str()?;
            let entries: Vec<&str> = value.split(':').collect();
            if !entries.iter().any(|e| inside(e)) {
                return None;
            }
            // An empty entry of a path list means the current folder: dropped with the image's
            let kept: Vec<&str> = entries.into_iter().filter(|e| !e.is_empty() && !inside(e)).collect();
            Some((key, (!kept.is_empty()).then(|| kept.join(":"))))
        })
        .collect()
}

/// Starts the app again, as `AppHandle::restart`. From an AppImage, what its start scripts pointed into the running
/// image is taken back first (`outside_image`): the new image would inherit it, its `#!/usr/bin/env bash` start script
/// would load the old image's libraries, and stop at once (`/usr/bin/env: … LIBSYSTEMD_254 not found`, #258). The new
/// image's scripts set them again for its own folder. Changing the environment is safe enough here: the server has
/// stopped and the app is about to exit
fn restart(app: &AppHandle) -> ! {
    #[cfg(target_os = "linux")]
    if let (Some(_), Some(dir)) = (std::env::var_os("APPIMAGE"), std::env::var_os("APPDIR")) {
        for (key, value) in outside_image(std::env::vars_os(), Path::new(&dir)) {
            match value {
                Some(value) => std::env::set_var(&key, value),
                None => std::env::remove_var(&key),
            }
        }
    }
    app.restart()
}

/// The newest release's package for this system, if newer than this app: downloaded while the server runs (the page
/// shows how far), checked against the project's key (tauri.conf.json), then the server stops and the package is
/// installed. Ok(false): nothing newer to install (the release's packages aren't there yet).
async fn download_and_install(app: &AppHandle, server: &Server) -> Result<bool, String> {
    use tauri_plugin_updater::Error as Not;
    let updater = app.updater().map_err(|e| e.to_string())?;
    let update = match updater.check().await {
        Ok(Some(update)) => update,
        // No newer version, or a release without a package for this system: one whose build failed is added later
        Ok(None) | Err(Not::ReleaseNotFound | Not::TargetNotFound(_) | Not::TargetsNotFound(_)) => return Ok(false),
        Err(e) => return Err(e.to_string()),
    };
    tell(server, "update downloading 0");
    let (mut got, mut told) = (0u64, 0u64);
    let bytes = update
        .download(
            |chunk, total| {
                got += chunk as u64;
                if let Some(total) = total.filter(|t| *t > 0) {
                    let percent = (got * 100 / total).min(100);
                    if percent >= told + PROGRESS_STEP {
                        told = percent;
                        tell(server, &format!("update downloading {percent}"));
                    }
                }
            },
            || {},
        )
        .await
        .map_err(|e| e.to_string())?;
    tell(server, "update installing");
    // The new version's files replace the running ones (Node's among them): the server stops first. On Windows the
    // installer takes over from here and starts the app again itself.
    stop_server(server);
    // From here the app starts again (the new version, or the old one if installing fails), with the arguments it had:
    // the window opens again if it was open
    if app.get_webview_window(WINDOW).is_some_and(|w| w.is_visible().unwrap_or(false)) {
        if let Ok(dir) = app.path().app_config_dir() {
            let _ = fs::create_dir_all(&dir);
            let _ = fs::write(dir.join(REOPEN_MARK), "La finestra era aperta: si riapre dopo l'aggiornamento.\n");
        }
    }
    update.install(bytes).map_err(|e| e.to_string())?;
    Ok(true)
}

/// «Aggiorna ora» in Stato: the update, then the app starts again with the new version. The person's files stay: they
/// are in the app-data folder, which no package touches. If installing fails once the server stopped, the app starts
/// again with the version it had.
async fn update(app: AppHandle) {
    let server = app.state::<Server>();
    if server.updating.swap(true, Ordering::SeqCst) {
        return;
    }
    tell(&server, "update checking");
    match download_and_install(&app, &server).await {
        Ok(true) => restart(&app),
        Ok(false) => tell(&server, "update none"),
        Err(e) if server.quitting.load(Ordering::SeqCst) => {
            let why = one_line(&e);
            let text = format!("L'aggiornamento non è riuscito ({why}). Job Radar riparte con la versione di prima.");
            let again = app.clone();
            app.dialog().message(text).title("Job Radar").kind(MessageDialogKind::Error).show(move |_| restart(&again));
            return;
        }
        Err(e) => tell(&server, &format!("update failed {}", one_line(&e))),
    }
    server.updating.store(false, Ordering::SeqCst);
}

/// Whether the server is still running (false once it stopped, or was stopped)
fn running(server: &Server) -> bool {
    let mut child = server.child.lock().unwrap();
    match child.as_mut().map(|c| c.try_wait()) {
        Some(Ok(None)) => true,
        Some(_) => {
            *child = None;
            false
        }
        None => false,
    }
}

/// Stops the server for good: the app quits
fn stop_server(server: &Server) {
    server.quitting.store(true, Ordering::SeqCst);
    stop_child(server);
}

/// The page changed the .env («Dal telefono»): the server stops, and supervise starts it again, which reads it afresh
fn restart_server(app: &AppHandle) {
    let Some(server) = app.try_state::<Server>() else { return };
    if !server.restarting.swap(true, Ordering::SeqCst) {
        stop_child(&server);
    }
}

/// The server's input closes and it stops by itself (index.ts), or it is stopped after STOP_TIMEOUT. Only the server
/// running now: after a restart supervise may start the next one before this sees the first one gone, and that one
/// is left alone
fn stop_child(server: &Server) {
    let Some(pid) = server.child.lock().unwrap().as_ref().map(|c| c.id()) else { return };
    drop(server.input.lock().unwrap().take());
    let same = || server.child.lock().unwrap().as_ref().is_some_and(|c| c.id() == pid);
    let deadline = Instant::now() + STOP_TIMEOUT;
    while same() && running(server) {
        if Instant::now() >= deadline {
            let mut child = server.child.lock().unwrap();
            if child.as_ref().is_some_and(|c| c.id() == pid) {
                if let Some(mut child) = child.take() {
                    let _ = child.kill();
                    let _ = child.wait();
                }
            }
            return;
        }
        thread::sleep(Duration::from_millis(100));
    }
}

enum Start {
    Ready,
    Stopped,
    Slow,
}

/// Waits for the page to answer, for the server to stop, or for READY_TIMEOUT
fn wait_ready(server: &Server) -> Start {
    let deadline = Instant::now() + READY_TIMEOUT;
    let addr: Option<SocketAddr> =
        (server.host.as_str(), server.port).to_socket_addrs().ok().and_then(|mut a| a.next());
    loop {
        if !running(server) {
            return Start::Stopped;
        }
        if addr.is_some_and(|a| TcpStream::connect_timeout(&a, Duration::from_secs(1)).is_ok()) {
            return Start::Ready;
        }
        if Instant::now() >= deadline {
            return Start::Slow;
        }
        thread::sleep(Duration::from_millis(250));
    }
}

/// Where a link of the page goes
#[derive(Debug, PartialEq)]
enum Link {
    /// The app's own page (its address and port): it stays in the window
    Page,
    /// Another site, an email address, a phone number: the system opens it (a site in the browser)
    Outside,
    /// Nothing opens it: javascript:, file:, data: and the like
    Refused,
}

fn link_kind(url: &Url, page: &Url) -> Link {
    if url.origin() == page.origin() || url.scheme() == "about" {
        Link::Page
    } else if matches!(url.scheme(), "http" | "https" | "mailto" | "tel") {
        Link::Outside
    } else {
        Link::Refused
    }
}

/// What the person reads once the page downloaded a file: they didn't choose where it went
fn saved_text(path: Option<&Path>) -> String {
    let name = |p: Option<&Path>| p.and_then(Path::file_name).map(|n| n.to_string_lossy().into_owned());
    match (name(path), name(path.and_then(Path::parent))) {
        (Some(file), Some(folder)) => format!("Il file {file} è nella cartella «{folder}»."),
        _ => "Il file è nella cartella dei download.".to_string(),
    }
}

/// Says where a file the page downloaded went, with a button that shows it in its folder
fn tell_saved(app: &AppHandle, path: Option<PathBuf>, success: bool) {
    let dialog = app.dialog();
    if !success {
        let text = "Il file non si è potuto scaricare. Riprova.";
        return dialog.message(text).title("Job Radar").kind(MessageDialogKind::Error).show(|_| {});
    }
    let text = saved_text(path.as_deref());
    let Some(path) = path else { return dialog.message(text).title("Job Radar").show(|_| {}) };
    let reveal = app.clone();
    dialog
        .message(text)
        .title("Job Radar")
        .buttons(MessageDialogButtons::OkCancelCustom("Mostra nella cartella".into(), "Chiudi".into()))
        .show(move |show| {
            if show {
                let _ = reveal.opener().reveal_item_in_dir(&path);
            }
        });
}

/// Brings the window forward: shown, not minimised, in front. On a Mac the app has a Dock icon while it shows
fn bring_forward(window: &WebviewWindow) {
    #[cfg(target_os = "macos")]
    let _ = window.app_handle().set_activation_policy(tauri::ActivationPolicy::Regular);
    let _ = window.show();
    let _ = window.unminimize();
    let _ = window.set_focus();
}

/// Closing the window hides it: the server goes on in the tray until «Esci»
fn hide_window(window: &Window) {
    let _ = window.hide();
    #[cfg(target_os = "macos")]
    let _ = window.app_handle().set_activation_policy(tauri::ActivationPolicy::Accessory);
}

/// Where the app's icon is, said to the person: the system's own words for the place
fn tray_place() -> &'static str {
    if cfg!(target_os = "macos") {
        "nella barra dei menu, in alto a destra"
    } else if cfg!(windows) {
        "in basso a destra, accanto all'orologio (se non la vedi, è sotto la freccia ^)"
    } else {
        "nella barra del sistema (su GNOME serve l'estensione «AppIndicator»)"
    }
}

/// What the first close says (#163): the window only hides, the searches go on, and how to stop it (Impostazioni, or
/// «Esci» in the icon's menu)
fn close_note(starts_with_computer: bool, place: &str) -> String {
    let (start, change) = if starts_with_computer {
        (" e parte da solo quando accendi il computer", " Lì puoi anche togliere «Avvia con il computer».")
    } else {
        ("", "")
    };
    format!(
        "Job Radar resta acceso anche a finestra chiusa: continua a cercare annunci{start}.\n\n\
         Per riaprire la finestra, apri Job Radar come ogni programma. Per spegnerlo: Impostazioni → «App sul \
         computer» → «Spegni Job Radar», oppure «Esci» nel menu della sua icona, {place}.{change}"
    )
}

/// Closing the window: the first time it says that Job Radar goes on and how to stop it, then hides it (a mark in the
/// config folder, so once). Said before hiding: with no window left, a Mac would put the message behind the others
fn close_window(window: &Window) {
    let app = window.app_handle();
    let Ok(dir) = app.path().app_config_dir() else { return hide_window(window) };
    let mark = dir.join(CLOSE_NOTE_MARK);
    // Not said again, nor at every close if the mark can't be written
    if mark.exists()
        || fs::create_dir_all(&dir).and_then(|_| fs::write(&mark, "La prima chiusura è stata spiegata.\n")).is_err()
    {
        return hide_window(window);
    }
    let on = app.autolaunch().is_enabled().unwrap_or(false);
    let window = window.clone();
    app.dialog()
        .message(close_note(on, tray_place()))
        .title("Job Radar")
        .kind(MessageDialogKind::Info)
        .parent(&window)
        .show(move |_| hide_window(&window));
}

/// The page's system for its stylesheet, as <html data-desktop>: "mac", "windows" or "linux"
fn desktop_system() -> &'static str {
    if cfg!(target_os = "macos") {
        "mac"
    } else if cfg!(windows) {
        "windows"
    } else {
        "linux"
    }
}

/// Run in the page before its own scripts, at every load: <html data-desktop="…"> tells it that it is in the app's
/// window, and on which system, without asking the shell. In a browser the page has no such mark
fn desktop_mark() -> String {
    format!(
        "(() => {{ const mark = () => {{ document.documentElement.dataset.desktop = '{}'; }}; \
         if (document.documentElement) return mark(); \
         new MutationObserver((_, seen) => {{ if (document.documentElement) {{ seen.disconnect(); mark(); }} }})\
         .observe(document, {{ childList: true }}); }})();",
        desktop_system()
    )
}

/// The one capability of the app: the page at the server's own address (any path), in the app's window, may use
/// WINDOW_PERMISSIONS. Tauri lets a remote page call nothing that a capability doesn't name
fn window_capability(page: &Url) -> CapabilityBuilder {
    let base = CapabilityBuilder::new("window-title-bar").local(false).remote(page.to_string()).window(WINDOW);
    WINDOW_PERMISSIONS.iter().fold(base, |capability, permission| capability.permission(*permission))
}

/// The app's window on the page. Within it only the app's own page: links elsewhere, and links that would open a new
/// window, go to the browser; files the page downloads go to the Downloads folder. No title bar of the system's: the
/// page's header is it (on a Mac the three buttons stay, over it), and the page may only move, minimise, maximise and
/// close its window (window_capability)
fn build_window(app: &AppHandle, page: Url, start: Url) -> tauri::Result<WebviewWindow> {
    app.add_capability(window_capability(&page))?;
    let (here, popups) = (page.clone(), page.clone());
    let (browser, popup_browser) = (app.clone(), app.clone());
    let saving: Arc<Mutex<HashMap<String, PathBuf>>> = Arc::default();
    let mut builder = WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::External(start))
        .title("Job Radar")
        .inner_size(WINDOW_SIZE.0, WINDOW_SIZE.1)
        .min_inner_size(WINDOW_MIN.0, WINDOW_MIN.1)
        // On a small laptop the first size would end behind the system's bar
        .prevent_overflow()
        .center()
        .on_navigation(move |url| match link_kind(url, &here) {
            Link::Page => true,
            Link::Outside => {
                let _ = browser.opener().open_url(url.as_str(), None::<&str>);
                false
            }
            Link::Refused => false,
        })
        // «Apri annuncio», the maps, Telegram, the release page…: the browser, also for a page of the app's own
        .on_new_window(move |url, _| {
            if link_kind(&url, &popups) != Link::Refused {
                let _ = popup_browser.opener().open_url(url.as_str(), None::<&str>);
            }
            NewWindowResponse::Deny
        })
        .on_download(move |webview, event| {
            match event {
                // Where the webview puts it (the Downloads folder, a number added if the name is taken), kept: on a
                // Mac the end of the download doesn't say
                DownloadEvent::Requested { url, destination } => {
                    saving.lock().unwrap().insert(url.to_string(), destination.clone());
                }
                DownloadEvent::Finished { url, path, success } => {
                    let kept = saving.lock().unwrap().remove(url.as_str());
                    tell_saved(webview.app_handle(), kept.or(path), success);
                }
                _ => {}
            }
            true
        })
        .on_document_title_changed(|window, title| {
            let _ = window.set_title(&title);
        })
        // The text can be made bigger, as in a browser (Ctrl/Cmd + and −, Ctrl and the wheel)
        .zoom_hotkeys_enabled(true)
        .initialization_script(desktop_mark());
    // On Windows the system still draws the window's shadow, and on Windows and Linux its edges still resize it (Tauri
    // does it for a window without the system's frame)
    #[cfg(not(target_os = "macos"))]
    {
        builder = builder.decorations(false);
    }
    #[cfg(target_os = "macos")]
    {
        builder = builder
            .title_bar_style(tauri::TitleBarStyle::Overlay)
            .hidden_title(true)
            .traffic_light_position(tauri::LogicalPosition::new(TRAFFIC_LIGHTS.0, TRAFFIC_LIGHTS.1));
    }
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone())?;
    }
    // The webview's own files (its storage and cache) in a folder of their own, not among the person's. A Mac keeps
    // them in ~/Library/WebKit
    #[cfg(not(target_os = "macos"))]
    {
        builder = builder.data_directory(app.path().app_local_data_dir()?.join("webview"));
    }
    builder.build()
}

/// «Job Radar si sta avviando…» in a small window of its own, while the server starts and the window is wanted (the
/// first start, the tray, the app opened again): made once, on a thread of its own as the page's window
fn show_starting(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(STARTING) {
        return bring_forward(&window);
    }
    if app.get_webview_window(WINDOW).is_some() {
        return;
    }
    let app = app.clone();
    thread::spawn(move || {
        let mut builder = WebviewWindowBuilder::new(&app, STARTING, WebviewUrl::App("index.html".into()))
            .title("Job Radar")
            .inner_size(STARTING_SIZE.0, STARTING_SIZE.1)
            .background_color(STARTING_COLOR)
            .resizable(false)
            .maximizable(false)
            .minimizable(false)
            .decorations(false)
            .center();
        // Its storage with the page's window's (build_window), not in a folder of its own
        #[cfg(not(target_os = "macos"))]
        if let Ok(dir) = app.path().app_local_data_dir() {
            builder = builder.data_directory(dir.join("webview"));
        }
        if let Ok(window) = builder.build() {
            bring_forward(&window);
        }
        // Made after the page's window (a server that answered at once): not needed
        if app.get_webview_window(WINDOW).is_some() {
            close_starting(&app);
        }
    });
}

/// The starting window goes: the page's window is there, or the start failed
fn close_starting(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(STARTING) {
        let _ = window.destroy();
    }
}

/// Shows the app's window on the page (made the first time), once the server answers: the first start, «Apri Job
/// Radar» in the tray, the app opened again. Asked for while the server is still starting, it opens when it answers
fn open_page(app: &AppHandle) {
    let Some(server) = app.try_state::<Server>() else { return };
    if !server.ready.load(Ordering::SeqCst) {
        server.wanted.store(true, Ordering::SeqCst);
        return show_starting(app);
    }
    if let Some(window) = app.get_webview_window(WINDOW) {
        return bring_forward(&window);
    }
    if server.opening.swap(true, Ordering::SeqCst) {
        return;
    }
    let Ok(page) = Url::parse(&server.url()) else { return };
    let start = window_start(&page, &server.token);
    let app = app.clone();
    // On a thread of its own: made in the handler of the menu or of a second launch, on Windows the window would wait
    // for itself forever (Tauri's docs)
    thread::spawn(move || {
        match build_window(&app, page.clone(), start) {
            Ok(window) => bring_forward(&window),
            // No webview to show it (WebView2 missing on Windows, which the installer adds): the browser shows the
            // page instead, without the secret (a browser's command line is not private): it asks for UI_PASSWORD
            Err(_) => {
                let _ = app.opener().open_url(page.as_str(), None::<&str>);
            }
        }
        close_starting(&app);
        app.state::<Server>().opening.store(false, Ordering::SeqCst);
    });
}

/// Says what went wrong, then the app closes (with its server)
fn fail(app: &AppHandle, text: String) {
    close_starting(app);
    app.dialog().message(text).title("Job Radar").kind(MessageDialogKind::Error).blocking_show();
    exit_failed(app);
}

/// The app closes after a failure, with its server
fn exit_failed(app: &AppHandle) {
    if let Some(server) = app.try_state::<Server>() {
        stop_server(&server);
    }
    app.exit(1);
}

/// What the person may do after a failed start (#163): the buttons of its message
#[derive(Debug, PartialEq, Clone)]
enum Choice {
    /// Put this copy back and start again
    Restore(String),
    OpenData,
    /// The releases' page, at the version before if known
    Previous(Option<String>),
    /// The server's last lines and where its log is, with «Segnala il problema»
    Details,
    Report,
    Close,
}

impl Choice {
    fn label(&self) -> &'static str {
        match self {
            Choice::Restore(_) => "Ripristina la copia",
            Choice::OpenData => "Apri la cartella dei dati",
            Choice::Previous(_) => "Scarica la versione precedente",
            Choice::Details => "Dettagli",
            Choice::Report => "Segnala il problema",
            Choice::Close => "Chiudi",
        }
    }
}

/// What the person reads when the server couldn't start, and the buttons (at most three, «Chiudi» last), by what the
/// server said of it; `what` when it said nothing (another failure, or no answer)
fn failure_message(failure: Option<&Failure>, what: &str) -> (String, Vec<Choice>) {
    const DAMAGED: &str = "Job Radar non riesce a leggere il suo archivio (annunci, voti, candidature e profili): il \
                           file sembra danneggiato.";
    match failure {
        Some(Failure::Damaged(Some((copy, when)))) => (
            format!(
                "{DAMAGED}\n\nC'è una copia di sicurezza del {when}: ripristinarla? Quello che è cambiato dopo andrà \
                 perso. Il file danneggiato resta nella cartella dei dati."
            ),
            vec![Choice::Restore(copy.clone()), Choice::Details, Choice::Close],
        ),
        Some(Failure::Damaged(None)) => (
            format!(
                "{DAMAGED}\n\nNon c'è una copia di sicurezza da ripristinare. Il file è data/job-radar.db nella \
                 cartella dei dati: chi ti aiuta con il computer può provare a recuperarlo."
            ),
            vec![Choice::OpenData, Choice::Details, Choice::Close],
        ),
        Some(Failure::Migration(before)) => {
            let version = before.as_ref().map(|v| format!(" ({v})")).unwrap_or_default();
            (
                format!(
                    "Job Radar non riesce a preparare il suo archivio per questa versione. Prima dell'aggiornamento \
                     ne ha fatto una copia, che resta nella cartella dei dati.\n\nPer usarlo subito, scarica e \
                     installa la versione precedente{version}. Nei dettagli puoi segnalare il problema, così viene \
                     corretto."
                ),
                vec![Choice::Previous(before.clone()), Choice::Details, Choice::Close],
            )
        }
        Some(Failure::Disk) => (
            "Job Radar non riesce a scrivere nella sua cartella dei dati: forse il disco è pieno, oppure la cartella \
             non si può modificare.\n\nLibera un po' di spazio sul disco e riapri Job Radar."
                .to_string(),
            vec![Choice::OpenData, Choice::Details, Choice::Close],
        ),
        None => (format!("{what} Nei dettagli ci sono le ultime righe del suo registro."), vec![Choice::Details, Choice::Close]),
    }
}

/// The button pressed, by its label; closing the message is «Chiudi»
fn chosen(answer: &MessageDialogResult, choices: &[Choice]) -> Choice {
    match answer {
        MessageDialogResult::Custom(label) => choices.iter().find(|c| c.label() == label).cloned().unwrap_or(Choice::Close),
        _ => Choice::Close,
    }
}

/// Shows a message with these buttons (one to three) and waits for one
fn ask_choice(app: &AppHandle, text: String, choices: &[Choice], kind: MessageDialogKind) -> Choice {
    let labels: Vec<String> = choices.iter().map(|c| c.label().to_string()).collect();
    let buttons = match labels.as_slice() {
        [a, b, c] => MessageDialogButtons::YesNoCancelCustom(a.clone(), b.clone(), c.clone()),
        [a, b] => MessageDialogButtons::OkCancelCustom(a.clone(), b.clone()),
        [a] => MessageDialogButtons::OkCustom(a.clone()),
        _ => MessageDialogButtons::Ok,
    };
    let answer = app.dialog().message(text).title("Job Radar").kind(kind).buttons(buttons).blocking_show_with_result();
    chosen(&answer, choices)
}

/// The releases' page for «Scarica la versione precedente»: at the version before, when the server knew it
fn previous_url(before: Option<&str>) -> String {
    match before {
        Some(version) => format!("{RELEASES_URL}/tag/v{version}"),
        None => RELEASES_URL.to_string(),
    }
}

/// A new issue with the bug form, its title and the version filled in: nothing of the person or the computer beyond
/// the app's version and the system's name; the log's lines are theirs to paste
fn report_url(version: &str, system: &str) -> Url {
    let title = format!("Desktop app does not start (v{version}, {system})");
    let what = "The desktop app stopped while starting. The last lines of its log (server.log), without names or \
                addresses:";
    Url::parse_with_params(
        NEW_ISSUE_URL,
        &[("template", "bug.yml"), ("title", title.as_str()), ("version", version), ("what", what)],
    )
    .expect("the project's issue address")
}

/// The server couldn't start, or stopped soon after: what went wrong, in Italian, and what can be done (#163). true:
/// the person chose a copy to put back, and the server starts again with it; false: the app closes
fn start_failed(app: &AppHandle, server: &Server, what: &str, from: u64) -> bool {
    close_starting(app);
    let failure = server.failure.lock().unwrap().take();
    let (text, choices) = failure_message(failure.as_ref(), what);
    match ask_choice(app, text, &choices, MessageDialogKind::Error) {
        Choice::Restore(copy) => {
            *server.restore.lock().unwrap() = Some(copy);
            // The person is here: the window opens once the server answers
            if !server.ready.load(Ordering::SeqCst) {
                server.wanted.store(true, Ordering::SeqCst);
                show_starting(app);
            }
            return true;
        }
        Choice::OpenData => open_folder(app, &Folder::Data),
        Choice::Previous(before) => {
            let _ = app.opener().open_url(previous_url(before.as_deref()), None::<&str>);
        }
        Choice::Details => {
            let text = stopped_text(what, server, from);
            if ask_choice(app, text, &[Choice::Report, Choice::Close], MessageDialogKind::Info) == Choice::Report {
                let url = report_url(&app.package_info().version.to_string(), desktop_system());
                let _ = app.opener().open_url(url.as_str(), None::<&str>);
            }
        }
        Choice::Report | Choice::Close => {}
    }
    false
}

/// What the person reads when the server stopped: its last lines and where the whole log is
fn stopped_text(what: &str, server: &Server, from: u64) -> String {
    let tail = log_tail(&server.log, from);
    let lines =
        if tail.is_empty() { String::new() } else { format!(" Le ultime righe del suo registro:\n\n{tail}\n\n") };
    format!("{what}{lines}Il registro completo è nel file {}", server.log.display())
}

/// Runs the server: started, waited for, the window opened the first time (not when the computer started the app,
/// unless it was asked for meanwhile), and started again if it stops after running a while
fn supervise(app: AppHandle, open_when_ready: bool) {
    thread::spawn(move || {
        let server = app.state::<Server>();
        if open_when_ready {
            show_starting(&app);
        }
        loop {
            let started = Instant::now();
            let from = match start_server(&app, &server) {
                Ok(from) => from,
                Err(e) => {
                    let text = format!("Job Radar non riesce ad avviare il suo server ({e}). Prova a reinstallarlo.");
                    return fail(&app, text);
                }
            };
            if !server.ready.load(Ordering::SeqCst) {
                match wait_ready(&server) {
                    Start::Ready => {
                        server.ready.store(true, Ordering::SeqCst);
                        if server.wanted.swap(false, Ordering::SeqCst) || open_when_ready {
                            open_page(&app);
                        }
                    }
                    Start::Stopped if server.quitting.load(Ordering::SeqCst) => return,
                    Start::Stopped if server.restarting.swap(false, Ordering::SeqCst) => continue,
                    Start::Stopped => {
                        if start_failed(&app, &server, "Job Radar si è fermato mentre partiva.", from) {
                            continue;
                        }
                        return exit_failed(&app);
                    }
                    Start::Slow => {
                        start_failed(&app, &server, "Job Radar non ha risposto entro 90 secondi.", from);
                        return exit_failed(&app);
                    }
                }
            }
            while running(&server) {
                thread::sleep(Duration::from_millis(500));
            }
            if server.quitting.load(Ordering::SeqCst) {
                return;
            }
            // Asked by the page: started again at once, the window left as it is (the page comes back by itself)
            if server.restarting.swap(false, Ordering::SeqCst) {
                continue;
            }
            if started.elapsed() < RESTART_AFTER {
                if start_failed(&app, &server, "Job Radar si è fermato poco dopo essere partito.", from) {
                    continue;
                }
                return exit_failed(&app);
            }
            // Stopped after a while (a crash, memory): started again, as Docker does
        }
    });
}

/// The port is taken (another Job Radar, the one in Docker for instance): the server couldn't listen there
fn port_taken(port: u16) -> bool {
    TcpListener::bind((Ipv4Addr::LOCALHOST, port)).is_err()
}

/// What the person reads then: the other program may be another account's, which can't be closed from here, so the
/// other way out too, another port in the .env
fn port_taken_text(port: u16, env: &Path) -> String {
    let other = port.max(DEFAULT_PORT).checked_add(1).unwrap_or(DEFAULT_PORT + 1);
    format!(
        "Job Radar non può partire: la porta {port} è già usata da un altro programma, forse un altro Job Radar (per \
         esempio quello in Docker, o quello di un altro account di questo computer). Chiudi l'altro programma e riapri \
         Job Radar.\n\nSe non puoi chiuderlo, usa un'altra porta: nel file {} scrivi in fondo la riga PORT={other}, \
         senza # davanti, salva e riapri Job Radar.",
        env.display()
    )
}

fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    #[cfg(target_os = "macos")]
    app.set_activation_policy(tauri::ActivationPolicy::Accessory);
    // The tray's name on Linux (shown on hover), otherwise the program's file name
    #[cfg(target_os = "linux")]
    gtk::glib::set_application_name("Job Radar");

    let handle = app.handle().clone();
    let home = app.path().app_data_dir()?;
    let logs = app.path().app_log_dir()?;
    fs::create_dir_all(&home)?;
    fs::create_dir_all(&logs)?;
    write_env_template(&home.join(".env"));
    let env = fs::read_to_string(home.join(".env")).unwrap_or_default();
    let server = Server {
        child: Mutex::new(None),
        input: Mutex::new(None),
        quitting: AtomicBool::new(false),
        restarting: AtomicBool::new(false),
        ready: AtomicBool::new(false),
        updating: AtomicBool::new(false),
        opening: AtomicBool::new(false),
        wanted: AtomicBool::new(false),
        failure: Mutex::new(None),
        restore: Mutex::new(None),
        token: launch_token(),
        log: logs.join("server.log"),
        host: page_host(&env),
        port: page_port(&env),
        home,
    };
    if port_taken(server.port) {
        let text = port_taken_text(server.port, &server.home.join(".env"));
        thread::spawn(move || fail(&handle, text));
        return Ok(());
    }
    app.manage(server);

    // Starts with the computer from the first run (the server searches and sends alerts in the background); the tray
    // turns it off, and that choice stays. While it is on, it is written again at every start, so it names the app
    // where it is now: the first run may have been from the Mac's disk image, or an AppImage moved since
    let asked = app.path().app_config_dir()?.join("autostart-set");
    if !asked.exists() {
        if app.autolaunch().enable().is_ok() {
            let _ = fs::create_dir_all(asked.parent().unwrap());
            let note = "Avvio con il computer acceso alla prima apertura: il menu dell'icona lo spegne.\n";
            let _ = fs::write(&asked, note);
        }
    } else if app.autolaunch().is_enabled().unwrap_or(false) {
        let _ = app.autolaunch().enable();
    }

    let starts_with_computer = app.autolaunch().is_enabled().unwrap_or(false);
    let title = format!("Job Radar {}", app.package_info().version);
    let version = MenuItem::with_id(app, "version", title, false, None::<&str>)?;
    let open = MenuItem::with_id(app, "open", "Apri Job Radar", true, None::<&str>)?;
    let autostart =
        CheckMenuItem::with_id(app, "autostart", "Avvia con il computer", true, starts_with_computer, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Esci", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &version,
            &PredefinedMenuItem::separator(app)?,
            &open,
            &autostart,
            &PredefinedMenuItem::separator(app)?,
            &quit,
        ],
    )?;
    app.manage(AutostartItem(autostart.clone()));
    let mut tray = TrayIconBuilder::with_id("job-radar")
        .tooltip("Job Radar")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "open" => open_page(app),
            "autostart" => set_autostart(app, !app.autolaunch().is_enabled().unwrap_or(false)),
            "quit" => quit_app(app),
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;

    // The window opens once the server answers, unless the computer started the app; after an update, if it was open
    let reopen = fs::remove_file(app.path().app_config_dir()?.join(REOPEN_MARK)).is_ok();
    supervise(handle, reopen || !std::env::args().any(|a| a == AUTOSTART_ARG));
    Ok(())
}

fn main() {
    tauri::Builder::default()
        // First: a second launch opens the page of the one already running instead of starting another server
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| open_page(app)))
        .plugin(tauri_plugin_autostart::Builder::new().arg(AUTOSTART_ARG).build())
        .plugin(tauri_plugin_dialog::init())
        // Without its script in the page: it would catch the links that open a new window and ask the shell to open
        // them, which the page isn't allowed to do, so they would do nothing. The window's own handlers open them
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        // Its script makes the page's `Notification` the computer's own (#262): the page shows them, also while its
        // window is hidden in the tray, when the person turned them on
        .plugin(tauri_plugin_notification::init())
        .setup(setup)
        .on_window_event(|window, event| {
            // The page's window only hides; the starting window may close (Alt+F4)
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == WINDOW {
                    api.prevent_close();
                    close_window(window);
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("Job Radar could not start")
        .run(|app, event| match event {
            // The window only hides: the app lives in the tray until «Esci»
            RunEvent::ExitRequested { api, code: None, .. } => api.prevent_exit(),
            // A Mac opens the running app again (the Dock, the Finder) instead of starting another
            #[cfg(target_os = "macos")]
            RunEvent::Reopen { .. } => open_page(app),
            RunEvent::Exit => {
                if let Some(server) = app.try_state::<Server>() {
                    stop_server(&server);
                }
            }
            _ => {}
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_first_close_says_that_job_radar_goes_on_and_where_to_stop_it() {
        let on = close_note(true, "nella barra dei menu");
        assert!(on.contains("resta acceso anche a finestra chiusa"), "{on}");
        assert!(on.contains("parte da solo quando accendi il computer"), "{on}");
        assert!(on.contains("Impostazioni → «App sul computer» → «Spegni Job Radar»"), "{on}");
        assert!(on.contains("«Esci» nel menu della sua icona, nella barra dei menu."), "{on}");
        assert!(on.contains("togliere «Avvia con il computer»"), "{on}");
        let off = close_note(false, "nella barra dei menu");
        assert!(!off.contains("accendi il computer") && !off.contains("Avvia con il computer"), "{off}");
        assert!(!tray_place().is_empty());
    }

    #[test]
    fn reads_the_port_and_host_as_the_server_does() {
        assert_eq!(page_port(""), 4317);
        assert_eq!(page_port("PORT=5000\n"), 5000);
        assert_eq!(page_port("# PORT=1\nPORT = \"5001\"\nPORT=5002\n"), 5002);
        assert_eq!(page_port("PORT=nope\n"), 4317);
        assert_eq!(page_port("PORT=0\n"), 4317);
        assert_eq!(page_port("export PORT=5003\n"), 5003);
        assert_eq!(page_port("REPORT=1\n"), 4317);
        assert_eq!(page_port("PORT=4318 # un'altra porta\n"), 4318);
        assert_eq!(page_port("PORT=\"4318\" # un'altra porta\n"), 4318);
        assert_eq!(page_port("PORT=\"4318 # dentro\"\n"), 4317, "as the server, which finds no number there");
        assert_eq!(page_host(""), "127.0.0.1");
        assert_eq!(page_host("HOST=0.0.0.0\n"), "127.0.0.1");
        assert_eq!(page_host("HOST=::\n"), "127.0.0.1");
        assert_eq!(page_host("HOST=192.168.1.20\n"), "192.168.1.20");
        assert_eq!(page_host("HOST=0.0.0.0 # il telefono\n"), "127.0.0.1");
    }

    #[test]
    fn a_taken_port_says_how_to_use_another() {
        let env = Path::new("/home/a/.local/share/io.github.m-bonanno.job-radar/.env");
        let text = port_taken_text(4317, env);
        assert!(text.contains("la porta 4317 è già usata") && text.contains("riga PORT=4318,"), "{text}");
        assert!(text.contains(&env.display().to_string()) && !text.contains("  "), "{text}");
        // The line it asks for is one the app reads
        assert_eq!(page_port(&format!("{ENV_TEMPLATE}PORT=4318\n")), 4318);
        // Each time another one, so that three programs on three ports don't send in circles
        assert!(port_taken_text(4319, env).contains("riga PORT=4320,"));
    }

    #[test]
    fn an_error_for_the_page_is_one_short_line() {
        assert_eq!(one_line("a\n  b\tc "), "a b c");
        assert_eq!(one_line(&"x".repeat(400)).len(), 300);
    }

    #[test]
    fn keeps_the_last_lines_of_the_log() {
        assert_eq!(last_lines("a\n\nb\nc\n", 2), "b\nc");
        assert_eq!(last_lines("", 5), "");
        assert_eq!(last_lines(&"x".repeat(300), 1).len(), 200);
    }

    fn config() -> serde_json::Value {
        serde_json::from_str(include_str!("../tauri.conf.json")).unwrap()
    }

    #[test]
    fn the_node_beside_the_app_has_the_apps_name() {
        let config = config();
        assert_eq!(config["bundle"]["externalBin"], serde_json::json!([format!("binaries/{NODE_BINARY}")]));
        // Every program the .deb puts in /usr/bin is the app's own
        let app = config["mainBinaryName"].as_str().unwrap();
        assert!(NODE_BINARY.starts_with(&format!("{app}-")), "{NODE_BINARY}");
    }

    #[test]
    fn the_mac_app_is_signed_without_the_hardened_runtime() {
        // Tauri signs the Node beside the app again, which drops Node's own permission to compile code as it runs:
        // under the hardened runtime V8 then can't set up its memory, and Node stops before running anything
        assert_eq!(config()["bundle"]["macOS"]["hardenedRuntime"], false);
    }

    #[test]
    fn only_the_apps_own_page_stays_in_the_window() {
        let page = Url::parse("http://127.0.0.1:4317/").unwrap();
        let kind = |url: &str| link_kind(&Url::parse(url).unwrap(), &page);
        assert_eq!(kind("http://127.0.0.1:4317/stato"), Link::Page);
        assert_eq!(kind("http://127.0.0.1:4317/api/export.csv?profile=p1&states=saved"), Link::Page);
        assert_eq!(kind("http://127.0.0.1:4317/api/interview.ics?profile=p1&job=freehire%3A1"), Link::Page);
        assert_eq!(kind("about:blank"), Link::Page);
        assert_eq!(kind("http://127.0.0.1:11434/"), Link::Outside);
        assert_eq!(kind("http://localhost:4317/"), Link::Outside);
        assert_eq!(kind("https://127.0.0.1:4317/"), Link::Outside);
        assert_eq!(kind("https://www.google.com/maps/dir/?api=1&travelmode=transit"), Link::Outside);
        assert_eq!(kind("https://calendar.google.com/calendar/render?action=TEMPLATE"), Link::Outside);
        assert_eq!(kind("https://t.me/BotFather"), Link::Outside);
        assert_eq!(kind("mailto:lavoro@example.com"), Link::Outside);
        assert_eq!(kind("javascript:alert(1)"), Link::Refused);
        assert_eq!(kind("file:///etc/passwd"), Link::Refused);
        assert_eq!(kind("data:text/html,ciao"), Link::Refused);
    }

    #[test]
    fn says_where_a_download_went() {
        let path = Path::new("/home/a/Scaricati/job-radar-p1-2026-12-05.csv");
        assert_eq!(saved_text(Some(path)), "Il file job-radar-p1-2026-12-05.csv è nella cartella «Scaricati».");
        assert_eq!(saved_text(None), "Il file è nella cartella dei download.");
    }

    #[test]
    fn the_page_in_the_window_may_only_move_minimise_maximise_close_it_zoom_print_and_notify() {
        use tauri::ipc::RuntimeCapability;
        use tauri::utils::acl::capability::{CapabilityFile, PermissionEntry};

        // A capability is what lets a page call the shell: the one made at run time, none in a folder or the config
        assert!(!Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities").exists());
        assert_eq!(config()["app"]["security"]["capabilities"], serde_json::Value::Null);
        assert_eq!(config()["app"]["withGlobalTauri"], serde_json::Value::Null);

        let page = Url::parse("http://127.0.0.1:4317/").unwrap();
        let CapabilityFile::Capability(capability) = window_capability(&page).build() else { panic!("one capability") };
        assert!(!capability.local);
        assert_eq!(capability.remote.unwrap().urls, ["http://127.0.0.1:4317/"]);
        assert_eq!(capability.windows, [WINDOW]);
        assert!(capability.webviews.is_empty());
        let named: Vec<String> = capability
            .permissions
            .iter()
            .map(|p| match p {
                PermissionEntry::PermissionRef(id) => id.get().to_string(),
                PermissionEntry::ExtendedPermission { .. } => panic!("no scopes"),
            })
            .collect();
        assert_eq!(
            named,
            [
                "core:window:allow-start-dragging",
                "core:window:allow-internal-toggle-maximize",
                "core:window:allow-minimize",
                "core:window:allow-toggle-maximize",
                "core:window:allow-is-maximized",
                "core:window:allow-close",
                "core:webview:allow-set-webview-zoom",
                "core:webview:allow-print",
                "notification:allow-is-permission-granted",
                "notification:allow-request-permission",
                "notification:allow-notify",
            ]
        );
        // Each is one Tauri knows (an unknown one would stop the app when the window opens): the window, webview and
        // notification plugins' permissions as the build found them
        let manifests: serde_json::Value =
            serde_json::from_str(include_str!("../gen/schemas/acl-manifests.json")).unwrap();
        for permission in WINDOW_PERMISSIONS {
            let (plugin, name) = permission.rsplit_once(':').unwrap();
            assert!(manifests[plugin]["permissions"][name].is_object(), "{permission}");
        }
    }

    #[test]
    fn the_page_knows_it_is_in_the_window_and_on_which_system() {
        let mark = desktop_mark();
        assert!(mark.contains(&format!("document.documentElement.dataset.desktop = '{}'", desktop_system())));
        assert!(["mac", "windows", "linux"].contains(&desktop_system()));
    }

    #[test]
    fn the_windows_installer_adds_webview2_when_missing() {
        let mode = &config()["bundle"]["windows"]["webviewInstallMode"];
        assert_eq!(mode["type"], "downloadBootstrapper");
    }

    #[test]
    fn the_server_gets_its_settings_from_its_own_env_file_only() {
        for key in ["PORT", "HOST", "NODE_OPTIONS", "WEB_DIST", "JOB_RADAR_UPDATER", "JOB_RADAR_LOCAL_TOKEN"] {
            assert!(NOT_INHERITED.contains(&key), "{key}");
        }
    }

    #[test]
    fn each_launch_has_a_secret_of_its_own_and_the_window_opens_with_it() {
        let (one, two) = (launch_token(), launch_token());
        assert_eq!(one.len(), 64);
        assert!(one.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(one, two);
        let page = Url::parse("http://127.0.0.1:4317/").unwrap();
        let start = window_start(&page, &one);
        assert_eq!(start.as_str(), format!("http://127.0.0.1:4317/?local={one}"));
        assert_eq!(link_kind(&start, &page), Link::Page);
    }

    #[test]
    fn reads_what_the_server_asks_as_it_writes_it() {
        // The lines of updates.ts (UPDATE_ASK) and desktop.ts (autostartAsk, QUIT_ASK)
        assert_eq!(ask_of(b"@job-radar-shell update\n"), Some(Ask::Update));
        assert_eq!(ask_of(b"@job-radar-shell autostart on\n"), Some(Ask::Autostart(true)));
        assert_eq!(ask_of(b"@job-radar-shell autostart off\r\n"), Some(Ask::Autostart(false)));
        assert_eq!(ask_of(b"@job-radar-shell quit\n"), Some(Ask::Quit));
        assert_eq!(ask_of(b"@job-radar-shell restart\n"), Some(Ask::Restart));
        assert_eq!(ask_of(b"@job-radar-shell open data\n"), Some(Ask::Open(Folder::Data)));
        assert_eq!(ask_of(b"@job-radar-shell open backups\n"), Some(Ask::Open(Folder::Backups)));
        assert_eq!(ask_of(b"@job-radar-shell open /etc\n"), Some(Ask::Unknown));
        assert_eq!(ask_of(b"@job-radar-shell something newer\n"), Some(Ask::Unknown));
        assert_eq!(ask_of(b"[pipeline] 3 new postings\n"), None);
    }

    #[test]
    fn writes_a_commented_env_once_and_reads_it_as_no_settings() {
        let dir = std::env::temp_dir().join(format!("job-radar-env-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join(".env");
        let _ = fs::remove_file(&path);
        write_env_template(&path);
        let text = fs::read_to_string(&path).unwrap();
        assert_eq!(text, ENV_TEMPLATE);
        // Every setting is off: the server and the shell see none
        assert_eq!(page_port(&text), DEFAULT_PORT);
        assert_eq!(page_host(&text), "127.0.0.1");
        assert!(text.lines().all(|l| l.is_empty() || l.starts_with('#')), "{text}");
        for key in ["HOST", "UI_PASSWORD", "AUTH_MODE", "PORT", "UPDATE_CHECK"] {
            assert!(text.contains(&format!("\n#{key}=")), "{key}");
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        }
        // Never written over
        fs::write(&path, "PORT=5000\n").unwrap();
        write_env_template(&path);
        assert_eq!(fs::read_to_string(&path).unwrap(), "PORT=5000\n");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_starting_window_is_the_apps_own_page() {
        let config = config();
        assert_eq!(config["build"]["frontendDist"], "../splash");
        let page = include_str!("../../splash/index.html");
        assert!(page.contains("<p>Si sta avviando…</p>"), "{page}");
        assert!(page.contains(r#"<html lang="it">"#));
        // It asks nothing of the app, and loads nothing from elsewhere
        assert!(!page.contains("<script") && !page.contains("http"), "{page}");
        assert_ne!(STARTING, WINDOW);
    }

    #[test]
    fn reads_why_the_server_could_not_open_its_database() {
        // The lines of failureLine (connection.ts)
        let copy = "job-radar-2026-12-04.db".to_string();
        let when = "4 dicembre 2026 alle ore 18:40".to_string();
        assert_eq!(
            ask_of("@job-radar-shell failed damaged job-radar-2026-12-04.db 4 dicembre 2026 alle ore 18:40\n".as_bytes()),
            Some(Ask::Failed(Failure::Damaged(Some((copy, when)))))
        );
        assert_eq!(ask_of(b"@job-radar-shell failed damaged\n"), Some(Ask::Failed(Failure::Damaged(None))));
        assert_eq!(ask_of(b"@job-radar-shell failed migration 0.26.1\n"), Some(Ask::Failed(Failure::Migration(Some("0.26.1".into())))));
        assert_eq!(ask_of(b"@job-radar-shell failed migration\r\n"), Some(Ask::Failed(Failure::Migration(None))));
        assert_eq!(ask_of(b"@job-radar-shell failed disk\n"), Some(Ask::Failed(Failure::Disk)));
        // Only a copy's name in its folder, and a version's: nothing else reaches the next start or a link
        assert_eq!(ask_of(b"@job-radar-shell failed damaged ../../secret.db today\n"), Some(Ask::Unknown));
        assert_eq!(ask_of(b"@job-radar-shell failed damaged job-radar-x.db\n"), Some(Ask::Unknown));
        assert_eq!(ask_of(b"@job-radar-shell failed migration 0.26/../x\n"), Some(Ask::Unknown));
        assert_eq!(ask_of(b"@job-radar-shell failed something newer\n"), Some(Ask::Unknown));
        assert!(NOT_INHERITED.contains(&"JOB_RADAR_RESTORE"), "only the shell asks for a copy to be put back");
    }

    #[test]
    fn a_failed_start_says_what_happened_in_italian_and_what_can_be_done() {
        let copy = Failure::Damaged(Some(("job-radar-2026-12-04.db".into(), "4 dicembre 2026 alle ore 18:40".into())));
        let (text, choices) = failure_message(Some(&copy), "");
        assert!(text.contains("il file sembra danneggiato") && text.contains("copia di sicurezza del 4 dicembre 2026 alle ore 18:40"), "{text}");
        assert!(text.contains("Il file danneggiato resta nella cartella dei dati"), "{text}");
        assert_eq!(choices, [Choice::Restore("job-radar-2026-12-04.db".into()), Choice::Details, Choice::Close]);

        let (text, choices) = failure_message(Some(&Failure::Damaged(None)), "");
        assert!(text.contains("Non c'è una copia di sicurezza"), "{text}");
        assert_eq!(choices, [Choice::OpenData, Choice::Details, Choice::Close]);

        let (text, choices) = failure_message(Some(&Failure::Migration(Some("0.26.1".into()))), "");
        assert!(text.contains("versione precedente (0.26.1)"), "{text}");
        assert_eq!(choices, [Choice::Previous(Some("0.26.1".into())), Choice::Details, Choice::Close]);

        let (text, choices) = failure_message(Some(&Failure::Disk), "");
        assert!(text.contains("forse il disco è pieno"), "{text}");
        assert_eq!(choices, [Choice::OpenData, Choice::Details, Choice::Close]);

        let (text, choices) = failure_message(None, "Job Radar si è fermato mentre partiva.");
        assert_eq!(text, "Job Radar si è fermato mentre partiva. Nei dettagli ci sono le ultime righe del suo registro.");
        assert_eq!(choices, [Choice::Details, Choice::Close]);

        // No variable names, no English, in what the person reads
        for failure in [Some(copy), Some(Failure::Damaged(None)), Some(Failure::Migration(None)), Some(Failure::Disk), None] {
            let (text, choices) = failure_message(failure.as_ref(), "Job Radar si è fermato.");
            assert!(!text.contains("JOB_RADAR") && !text.contains("database") && !text.contains("  "), "{text}");
            assert!(choices.len() <= 3 && choices.last() == Some(&Choice::Close), "{choices:?}");
        }
    }

    #[test]
    fn the_button_pressed_is_found_by_its_label_and_closing_is_chiudi() {
        let choices = [Choice::Restore("job-radar-2026-12-04.db".into()), Choice::Details, Choice::Close];
        let answer = |label: &str| MessageDialogResult::Custom(label.to_string());
        assert_eq!(chosen(&answer("Ripristina la copia"), &choices), choices[0]);
        assert_eq!(chosen(&answer("Dettagli"), &choices), Choice::Details);
        assert_eq!(chosen(&answer("Chiudi"), &choices), Choice::Close);
        assert_eq!(chosen(&MessageDialogResult::Cancel, &choices), Choice::Close);
        assert_eq!(chosen(&answer("Something else"), &choices), Choice::Close);
    }

    #[test]
    fn the_links_of_a_failed_start_go_to_the_project_and_carry_nothing_personal() {
        assert_eq!(previous_url(Some("0.26.1")), "https://github.com/m-bonanno/job-radar/releases/tag/v0.26.1");
        assert_eq!(previous_url(None), "https://github.com/m-bonanno/job-radar/releases");
        let url = report_url("0.27.0", "windows");
        assert_eq!(url.host_str(), Some("github.com"));
        assert_eq!(url.path(), "/m-bonanno/job-radar/issues/new");
        let fields: HashMap<String, String> = url.query_pairs().into_owned().collect();
        assert_eq!(fields["template"], "bug.yml");
        assert_eq!(fields["title"], "Desktop app does not start (v0.27.0, windows)");
        assert_eq!(fields["version"], "0.27.0");
        assert_eq!(fields.len(), 4, "{fields:?}");
    }

    #[test]
    fn a_restart_from_an_appimage_drops_what_points_into_the_old_image() {
        let dir = "/tmp/.mount_Job-RaAbC";
        let vars = [
            ("LD_LIBRARY_PATH", format!("{dir}/usr/lib/:{dir}/usr/lib/x86_64-linux-gnu/:/opt/mine/lib")),
            ("PATH", format!("{dir}/usr/bin/:{dir}/usr/sbin/:/usr/local/bin:/usr/bin")),
            ("XDG_DATA_DIRS", format!("{dir}/usr/share:/usr/share:/usr/local/share")),
            ("GTK_PATH", format!("{dir}//usr/lib/gtk-3.0")),
            ("GTK_DATA_PREFIX", dir.to_string()),
            ("APPDIR", dir.to_string()),
            // linuxdeploy's AppRun.wrapped appends the person's own value, here none: a trailing empty entry
            ("QT_PLUGIN_PATH", format!("{dir}/usr/lib/qt5/plugins/:")),
            ("HOME", "/home/someone".to_string()),
            ("GTK_THEME", String::new()),
            // Another image's folder whose name only starts the same
            ("OTHER", format!("{dir}2/usr/lib")),
        ];
        let mut changes = outside_image(vars.iter().map(|(k, v)| (k.into(), v.into())), Path::new(dir));
        changes.sort();
        let changes: Vec<(String, Option<String>)> =
            changes.into_iter().map(|(k, v)| (k.into_string().unwrap(), v)).collect();
        let expected: Vec<(String, Option<String>)> = vec![
            ("APPDIR".into(), None),
            ("GTK_DATA_PREFIX".into(), None),
            ("GTK_PATH".into(), None),
            ("LD_LIBRARY_PATH".into(), Some("/opt/mine/lib".into())),
            ("PATH".into(), Some("/usr/local/bin:/usr/bin".into())),
            ("QT_PLUGIN_PATH".into(), None),
            ("XDG_DATA_DIRS".into(), Some("/usr/share:/usr/local/share".into())),
        ];
        assert_eq!(changes, expected);
        // A folder given with its trailing slash reads the same, and no folder changes nothing
        let slash = format!("{dir}/");
        assert_eq!(outside_image([("GTK_PATH".into(), format!("{dir}/x").into())], Path::new(&slash)).len(), 1);
        assert!(outside_image([("PATH".into(), "/usr/bin".into())], Path::new("")).is_empty());
    }
}
