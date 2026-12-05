// Job Radar's desktop app (#113): a small shell around the one-file server (scripts/bundle-server.ts). It runs the
// server with the Node binary shipped beside it (nothing to install), keeps the person's files in the app-data folder
// (JOB_RADAR_HOME: .env, data/, private/, models/), opens the page in the default browser and lives in the tray:
// «Apri Job Radar», «Avvia con il computer», «Esci». It has no window of its own: the page is the one a phone opens
// too. It updates itself when Stato's «Aggiorna ora» asks (the server passes the ask on): the newest release's package,
// checked against the project's signing key, then the app starts again. Only then does the shell itself ask anything
// of the internet (GitHub); the server's own requests are in docs/privacy.md.

// No console window on Windows
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs::{self, File, OpenOptions};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, RunEvent};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_updater::UpdaterExt;

/// Given to the app when the computer starts it: then the page doesn't open by itself
const AUTOSTART_ARG: &str = "--autostart";
/// The server's port when the .env doesn't set PORT (as config.ts)
const DEFAULT_PORT: u16 = 4317;
/// How long the page may take to answer: the first start makes the database
const READY_TIMEOUT: Duration = Duration::from_secs(90);
/// A server that stops after running this long is started again; sooner, something in its settings is wrong
const RESTART_AFTER: Duration = Duration::from_secs(60);
/// How long the server has to stop by itself when the app quits
const STOP_TIMEOUT: Duration = Duration::from_secs(5);
/// Above this size the server's log starts afresh, the old one kept as server.log.1
const LOG_MAX_BYTES: u64 = 5 * 1024 * 1024;
/// The person's environment doesn't reach the server for these: the .env in the app-data folder decides
const NOT_INHERITED: [&str; 12] = [
    "PORT", "HOST", "NODE_ENV", "NODE_OPTIONS", "WEB_DIST", "DATA_DIR", "PRIVATE_DIR", "MODELS_DIR", "APP_VERSION",
    "JOB_RADAR_HOME", "JOB_RADAR_PACKAGE", "JOB_RADAR_UPDATER",
];
/// How a line of the server's output asks the shell for something (updates.ts): such lines don't go to the log
const ASK_MARK: &[u8] = b"@job-radar-shell ";
/// How often the page hears how far the download is, in percent
const PROGRESS_STEP: u64 = 5;
/// The Node binary shipped beside the app (externalBin in tauri.conf.json, .exe on Windows). It has the app's own name:
/// the .deb puts it in /usr/bin, where a plain `node` would clash with the system's Node
const NODE_BINARY: &str = "job-radar-node";

/// The server process and what the shell knows of it
struct Server {
    child: Mutex<Option<Child>>,
    /// The server's input: how an update goes, a line at a time (updates.ts); dropping it tells the server to stop
    /// (index.ts)
    input: Mutex<Option<ChildStdin>>,
    /// Set when the app quits: the server stopping then is expected
    quitting: AtomicBool,
    /// Set once the page answered: from then on the tray and a second launch open it
    ready: AtomicBool,
    /// Set while an update is under way: a second ask waits for it
    updating: AtomicBool,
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

/// The value of KEY in a .env file, as the server reads it (the last line wins; quotes and spaces around it dropped)
fn env_value(text: &str, key: &str) -> Option<String> {
    text.lines()
        .filter_map(|line| {
            let line = line.trim();
            let line = line.strip_prefix("export ").unwrap_or(line);
            let (k, v) = line.split_once('=')?;
            (k.trim() == key).then(|| v.trim().trim_matches(|c| c == '"' || c == '\'').trim().to_string())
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
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::from(errors));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW: no black window for the server
        command.creation_flags(0x0800_0000);
    }
    let mut child = command.spawn().map_err(|e| format!("{}: {e}", node.display()))?;
    if let Some(output) = child.stdout.take() {
        relay(app.clone(), output, log);
    }
    *server.input.lock().unwrap() = child.stdin.take();
    *server.child.lock().unwrap() = Some(child);
    Ok(from)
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
            match line.strip_prefix(ASK_MARK) {
                Some(ask) if ask.trim_ascii() == b"update" => {
                    let app = app.clone();
                    tauri::async_runtime::spawn(async move { update(app).await });
                }
                Some(_) => {}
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

/// An error on one line, for the page
fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(300).collect()
}

/// The newest release's package for this system, if newer than this app: downloaded while the server runs (the page
/// shows how far), checked against the project's key (tauri.conf.json), then the server stops and the package is
/// installed. Ok(false): nothing newer to install (the release's packages aren't there yet).
async fn download_and_install(app: &AppHandle, server: &Server) -> Result<bool, String> {
    use tauri_plugin_updater::Error as Not;
    let updater = app.updater().map_err(|e| e.to_string())?;
    let update = match updater.check().await {
        Ok(Some(update)) => update,
        // No newer version, no release file yet, or no package for this system in it: a release's packages are
        // attached some minutes after it is out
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
        Ok(true) => app.restart(),
        Ok(false) => tell(&server, "update none"),
        Err(e) if server.quitting.load(Ordering::SeqCst) => {
            let why = one_line(&e);
            let text = format!("L'aggiornamento non è riuscito ({why}). Job Radar riparte con la versione di prima.");
            let again = app.clone();
            app.dialog().message(text).title("Job Radar").kind(MessageDialogKind::Error).show(move |_| again.restart());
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

/// Stops the server: its input closes and it stops by itself (index.ts), or it is stopped after STOP_TIMEOUT
fn stop_server(server: &Server) {
    server.quitting.store(true, Ordering::SeqCst);
    drop(server.input.lock().unwrap().take());
    let deadline = Instant::now() + STOP_TIMEOUT;
    while running(server) {
        if Instant::now() >= deadline {
            if let Some(mut child) = server.child.lock().unwrap().take() {
                let _ = child.kill();
                let _ = child.wait();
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

fn open_page(app: &AppHandle) {
    if let Some(server) = app.try_state::<Server>() {
        if server.ready.load(Ordering::SeqCst) {
            let _ = app.opener().open_url(server.url(), None::<&str>);
        }
    }
}

/// Says what went wrong, then the app closes (with its server)
fn fail(app: &AppHandle, text: String) {
    app.dialog().message(text).title("Job Radar").kind(MessageDialogKind::Error).blocking_show();
    if let Some(server) = app.try_state::<Server>() {
        stop_server(&server);
    }
    app.exit(1);
}

/// What the person reads when the server stopped: its last lines and where the whole log is
fn stopped_text(what: &str, server: &Server, from: u64) -> String {
    let tail = log_tail(&server.log, from);
    let lines =
        if tail.is_empty() { String::new() } else { format!(" Le ultime righe del suo registro:\n\n{tail}\n\n") };
    format!("{what}{lines}Il registro completo è nel file {}", server.log.display())
}

/// Runs the server: started, waited for, the page opened the first time (not when the computer started the app),
/// and started again if it stops after running a while
fn supervise(app: AppHandle, open_when_ready: bool) {
    thread::spawn(move || {
        let server = app.state::<Server>();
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
                        if open_when_ready {
                            open_page(&app);
                        }
                    }
                    Start::Stopped if server.quitting.load(Ordering::SeqCst) => return,
                    Start::Stopped => {
                        return fail(&app, stopped_text("Job Radar si è fermato mentre partiva.", &server, from))
                    }
                    Start::Slow => {
                        return fail(&app, stopped_text("Job Radar non ha risposto entro 90 secondi.", &server, from))
                    }
                }
            }
            while running(&server) {
                thread::sleep(Duration::from_millis(500));
            }
            if server.quitting.load(Ordering::SeqCst) {
                return;
            }
            if started.elapsed() < RESTART_AFTER {
                return fail(&app, stopped_text("Job Radar si è fermato.", &server, from));
            }
            // Stopped after a while (a crash, memory): started again, as Docker does
        }
    });
}

/// The port is taken (another Job Radar, the one in Docker for instance): the server couldn't listen there
fn port_taken(port: u16) -> bool {
    TcpListener::bind((Ipv4Addr::LOCALHOST, port)).is_err()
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
    let env = fs::read_to_string(home.join(".env")).unwrap_or_default();
    let server = Server {
        child: Mutex::new(None),
        input: Mutex::new(None),
        quitting: AtomicBool::new(false),
        ready: AtomicBool::new(false),
        updating: AtomicBool::new(false),
        log: logs.join("server.log"),
        host: page_host(&env),
        port: page_port(&env),
        home,
    };
    if port_taken(server.port) {
        let text = format!(
            "Job Radar non può partire: la porta {} è già usata da un altro programma, forse un altro Job Radar \
             (per esempio quello in Docker). Chiudi l'altro programma e riapri Job Radar.",
            server.port
        );
        thread::spawn(move || fail(&handle, text));
        return Ok(());
    }
    app.manage(server);

    // Starts with the computer from the first run (the server searches and sends alerts in the background); the tray
    // turns it off, and that choice stays
    let asked = app.path().app_config_dir()?.join("autostart-set");
    if !asked.exists() {
        if app.autolaunch().enable().is_ok() {
            let _ = fs::create_dir_all(asked.parent().unwrap());
            let note = "Avvio con il computer acceso alla prima apertura: il menu dell'icona lo spegne.\n";
            let _ = fs::write(&asked, note);
        }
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
    let toggle = autostart.clone();
    let mut tray = TrayIconBuilder::with_id("job-radar")
        .tooltip("Job Radar")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "open" => open_page(app),
            "autostart" => {
                let launcher = app.autolaunch();
                let on = launcher.is_enabled().unwrap_or(false);
                let _ = if on { launcher.disable() } else { launcher.enable() };
                let _ = toggle.set_checked(launcher.is_enabled().unwrap_or(on));
            }
            "quit" => {
                if let Some(server) = app.try_state::<Server>() {
                    stop_server(&server);
                }
                app.exit(0);
            }
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;

    supervise(handle, !std::env::args().any(|a| a == AUTOSTART_ARG));
    Ok(())
}

fn main() {
    tauri::Builder::default()
        // First: a second launch opens the page of the one already running instead of starting another server
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| open_page(app)))
        .plugin(tauri_plugin_autostart::Builder::new().arg(AUTOSTART_ARG).build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(setup)
        .build(tauri::generate_context!())
        .expect("Job Radar could not start")
        .run(|app, event| match event {
            // No window to close: the app lives in the tray until «Esci»
            RunEvent::ExitRequested { api, code: None, .. } => api.prevent_exit(),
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
    fn reads_the_port_and_host_as_the_server_does() {
        assert_eq!(page_port(""), 4317);
        assert_eq!(page_port("PORT=5000\n"), 5000);
        assert_eq!(page_port("# PORT=1\nPORT = \"5001\"\nPORT=5002\n"), 5002);
        assert_eq!(page_port("PORT=nope\n"), 4317);
        assert_eq!(page_port("PORT=0\n"), 4317);
        assert_eq!(page_port("export PORT=5003\n"), 5003);
        assert_eq!(page_port("REPORT=1\n"), 4317);
        assert_eq!(page_host(""), "127.0.0.1");
        assert_eq!(page_host("HOST=0.0.0.0\n"), "127.0.0.1");
        assert_eq!(page_host("HOST=::\n"), "127.0.0.1");
        assert_eq!(page_host("HOST=192.168.1.20\n"), "192.168.1.20");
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
    fn the_server_gets_its_settings_from_its_own_env_file_only() {
        for key in ["PORT", "HOST", "NODE_OPTIONS", "WEB_DIST", "JOB_RADAR_UPDATER"] {
            assert!(NOT_INHERITED.contains(&key), "{key}");
        }
    }
}
