// Job Radar's desktop app (#113): a small shell around the one-file server (scripts/bundle-server.ts). It runs the
// server with the Node binary shipped beside it (nothing to install), keeps the person's files in the app-data folder
// (JOB_RADAR_HOME: .env, data/, private/, models/), opens the page in the default browser and lives in the tray:
// «Apri Job Radar», «Avvia con il computer», «Esci». It has no window of its own: the page is the one a phone opens
// too. The shell itself sends nothing anywhere; the server's own requests are in docs/privacy.md.

// No console window on Windows
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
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
const NOT_INHERITED: [&str; 11] = [
    "PORT", "HOST", "NODE_ENV", "NODE_OPTIONS", "WEB_DIST", "DATA_DIR", "PRIVATE_DIR", "MODELS_DIR", "APP_VERSION",
    "JOB_RADAR_HOME", "JOB_RADAR_PACKAGE",
];

/// The server process and what the shell knows of it
struct Server {
    child: Mutex<Option<Child>>,
    /// The server's input, never written to: dropping it tells the server to stop (index.ts)
    input: Mutex<Option<ChildStdin>>,
    /// Set when the app quits: the server stopping then is expected
    quitting: AtomicBool,
    /// Set once the page answered: from then on the tray and a second launch open it
    ready: AtomicBool,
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

/// The Node binary shipped beside the app (externalBin in tauri.conf.json)
fn node_path() -> Result<PathBuf, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let node = exe.with_file_name(if cfg!(windows) { "node.exe" } else { "node" });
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
        .stdin(Stdio::piped())
        .stdout(Stdio::from(log))
        .stderr(Stdio::from(errors));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW: no black window for the server
        command.creation_flags(0x0800_0000);
    }
    let mut child = command.spawn().map_err(|e| format!("{}: {e}", node.display()))?;
    *server.input.lock().unwrap() = child.stdin.take();
    *server.child.lock().unwrap() = Some(child);
    Ok(from)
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
    fn keeps_the_last_lines_of_the_log() {
        assert_eq!(last_lines("a\n\nb\nc\n", 2), "b\nc");
        assert_eq!(last_lines("", 5), "");
        assert_eq!(last_lines(&"x".repeat(300), 1).len(), 200);
    }

    #[test]
    fn the_server_gets_its_settings_from_its_own_env_file_only() {
        for key in ["PORT", "HOST", "NODE_OPTIONS", "WEB_DIST"] {
            assert!(NOT_INHERITED.contains(&key), "{key}");
        }
    }
}
