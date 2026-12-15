// Application de bureau EdgesLab.
//
// - À l'ouverture : démarre le serveur EdgesLab (docker compose up -d), attend qu'il réponde,
//   puis affiche l'interface (http://127.0.0.1:8484, réservée au PC).
// - À la fermeture : arrête le serveur (docker compose stop). Si une tâche tourne encore
//   (téléchargement, test, installation...), on demande : attendre la fin, continuer en
//   arrière-plan (le serveur reste allumé), ou arrêter quand même.
//
// Le dossier du projet (celui qui contient docker-compose.yml) est cherché dans
// EDGESLAB_PROJET, puis ~/.config/edgeslab/bureau.json, puis quelques emplacements courants ;
// sinon l'application le demande une fois et le retient.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::{Path, PathBuf};
use std::process::Command;
use std::thread;
use std::time::{Duration, Instant};

use tauri::webview::DownloadEvent;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult};

// adresse de l'interface (réservée au PC) ; EDGESLAB_URL pour une autre instance (essais)
fn adresse() -> String {
    std::env::var("EDGESLAB_URL").unwrap_or_else(|_| "http://127.0.0.1:8484".into())
}

fn config() -> PathBuf {
    let base = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| dirs_home().join(".config"));
    base.join("edgeslab").join("bureau.json")
}

fn dirs_home() -> PathBuf {
    std::env::var_os("HOME").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("."))
}

fn est_projet(p: &Path) -> bool {
    p.join("docker-compose.yml").is_file()
}

fn dossier_projet() -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("EDGESLAB_PROJET").map(PathBuf::from) {
        if est_projet(&p) {
            return Some(p);
        }
    }
    if let Ok(texte) = std::fs::read_to_string(config()) {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&texte) {
            if let Some(p) = v.get("projet").and_then(|x| x.as_str()).map(PathBuf::from) {
                if est_projet(&p) {
                    return Some(p);
                }
            }
        }
    }
    let home = dirs_home();
    [home.join("Documents/carriere/edgeslab"), home.join("edgeslab"), home.join("Documents/edgeslab")]
        .into_iter()
        .find(|p| est_projet(p))
}

fn retenir_projet(p: &Path) {
    let c = config();
    if let Some(d) = c.parent() {
        let _ = std::fs::create_dir_all(d);
    }
    let _ = std::fs::write(c, serde_json::json!({ "projet": p }).to_string());
}

fn compose(projet: &Path, args: &[&str]) -> Result<(), String> {
    let sortie = Command::new("docker")
        .arg("compose")
        .args(args)
        .current_dir(projet)
        .output()
        .map_err(|e| format!("Docker est introuvable ({e}). Installez Docker, puis relancez EdgesLab."))?;
    if sortie.status.success() {
        Ok(())
    } else {
        let err = String::from_utf8_lossy(&sortie.stderr);
        let derniere = err.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("erreur inconnue");
        Err(format!("docker compose {} : {}", args.join(" "), derniere.trim()))
    }
}

// journal de démarrage : ~/.cache/edgeslab/bureau.log (diagnostic des ouvertures bloquées)
fn journal(texte: &str) {
    use std::io::Write;
    let d = dirs_home().join(".cache/edgeslab");
    let _ = std::fs::create_dir_all(&d);
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(d.join("bureau.log")) {
        let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
        let _ = writeln!(f, "{t} {texte}");
    }
}

fn serveur_repond() -> bool {
    ureq::get(&format!("{}/api/etat", adresse())).timeout(Duration::from_secs(2)).call().is_ok()
}

fn taches_en_cours() -> usize {
    let Ok(rep) = ureq::get(&format!("{}/api/taches", adresse())).timeout(Duration::from_secs(3)).call() else {
        return 0;
    };
    let Ok(texte) = rep.into_string() else { return 0 };
    let Ok(v) = serde_json::from_str::<serde_json::Value>(&texte) else { return 0 };
    v.as_array()
        .map(|l| l.iter().filter(|t| t.get("etat").and_then(|e| e.as_str()) == Some("en_cours")).count())
        .unwrap_or(0)
}

// petit message sur l'écran d'accueil (ui/index.html)
fn annoncer(fenetre: &WebviewWindow, fonction: &str, texte: &str) {
    let _ = fenetre.eval(&format!("window.{fonction} && window.{fonction}({})", serde_json::json!(texte)));
}

fn demarrer(app: AppHandle) {
    journal("demarrer");
    let Some(fenetre) = app.get_webview_window("principale") else { return };
    let projet = match dossier_projet() {
        Some(p) => p,
        None => {
            annoncer(&fenetre, "etat", "Choisissez le dossier d'EdgesLab (celui qui contient docker-compose.yml)");
            match app.dialog().file().set_title("Dossier d'EdgesLab").blocking_pick_folder() {
                Some(choix) => match choix.into_path() {
                    Ok(p) if est_projet(&p) => {
                        retenir_projet(&p);
                        p
                    }
                    _ => {
                        annoncer(&fenetre, "erreur", "Ce dossier ne contient pas docker-compose.yml.");
                        return;
                    }
                },
                None => {
                    annoncer(&fenetre, "erreur", "Aucun dossier choisi : EdgesLab ne peut pas démarrer.");
                    return;
                }
            }
        }
    };
    app.manage(Projet(projet.clone()));

    // Une seule boucle, sans limite : le serveur est (re)démarré tant qu'il ne répond pas.
    // Cause réelle des ouvertures bloquées (reproduite le 2026-12-15) : rouvrir l'appli pendant le
    // `docker compose stop` de la fermeture précédente. `up -d` voyait le conteneur encore « en marche »
    // et ne faisait rien, puis l'arrêt se terminait : l'ancienne boucle attendait 120 s un serveur éteint.
    if !serveur_repond() {
        annoncer(&fenetre, "etat", "Démarrage du serveur EdgesLab");
        journal("up -d (serveur éteint)");
        if let Err(e) = compose(&projet, &["up", "-d"]) {
            journal(&format!("up -d : {e}"));
            annoncer(&fenetre, "erreur", &e);
            return;
        }
    }
    let cible = adresse();
    let mut sans_reponse = Instant::now();
    loop {
        if fenetre.url().map(|u| u.as_str().starts_with(&cible)).unwrap_or(false) {
            break;
        }
        let repond = serveur_repond();
        journal(&format!("boucle url={} repond={repond}", fenetre.url().map(|u| u.to_string()).unwrap_or_default()));
        if repond {
            sans_reponse = Instant::now();
            annoncer(&fenetre, "pret", &cible);
        } else if sans_reponse.elapsed() > Duration::from_secs(4) {
            annoncer(&fenetre, "etat", "Démarrage du serveur EdgesLab");
            let r = compose(&projet, &["up", "-d"]);
            journal(&format!("up -d (relance) : {r:?}"));
            sans_reponse = Instant::now();
        }
        thread::sleep(Duration::from_millis(500));
    }
}

struct Projet(PathBuf);

fn dossier_telechargements() -> PathBuf {
    if let Ok(s) = Command::new("xdg-user-dir").arg("DOWNLOAD").output() {
        let p = PathBuf::from(String::from_utf8_lossy(&s.stdout).trim());
        if p.is_dir() {
            return p;
        }
    }
    let home = dirs_home();
    [home.join("Téléchargements"), home.join("Downloads")].into_iter().find(|p| p.is_dir()).unwrap_or(home)
}

fn horodatage() -> String {
    Command::new("date")
        .arg("+%Y-%m-%d-%H%M")
        .output()
        .map(|s| String::from_utf8_lossy(&s.stdout).trim().to_string())
        .unwrap_or_default()
}

fn arreter_et_quitter(app: &AppHandle) {
    if let Some(f) = app.get_webview_window("principale") {
        let _ = f.hide();
    }
    if let Some(p) = app.try_state::<Projet>() {
        let _ = compose(&p.0, &["stop"]);
    }
    app.exit(0);
}

fn fermeture(app: AppHandle) {
    let n = taches_en_cours();
    if n == 0 {
        arreter_et_quitter(&app);
        return;
    }
    let texte = if n == 1 {
        "Une tâche est encore en cours (téléchargement, test ou installation).".to_string()
    } else {
        format!("{n} tâches sont encore en cours (téléchargement, test ou installation).")
    };
    let reponse = app
        .dialog()
        .message(format!("{texte}\n\nEn arrière-plan, le serveur reste allumé et la tâche continue ; vous la retrouverez à la prochaine ouverture."))
        .title("Fermer EdgesLab ?")
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::YesNoCancelCustom(
            "Continuer en arrière-plan".into(),
            "Arrêter quand même".into(),
            "Attendre la fin".into(),
        ))
        .blocking_show_with_result();
    match reponse {
        MessageDialogResult::Custom(c) if c == "Continuer en arrière-plan" => app.exit(0),
        MessageDialogResult::Yes => app.exit(0),
        MessageDialogResult::Custom(c) if c == "Arrêter quand même" => arreter_et_quitter(&app),
        MessageDialogResult::No => arreter_et_quitter(&app),
        _ => {} // attendre : la fenêtre reste ouverte
    }
}

fn main() {
    // Rendu WebKitGTK par la carte graphique (DMA-BUF), laissé actif : défilement fluide, même mémoire et même
    // processeur que le rendu logiciel (mesuré le 2026-12-16 : ~550 Mo dans les deux cas). Pour revenir au rendu
    // logiciel en cas d'écran blanc ou de clignotement : WEBKIT_DISABLE_DMABUF_RENDERER=1 edgeslab-bureau
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            // fenêtre créée ici (et non dans tauri.conf.json) pour gérer les téléchargements :
            // le rapport PDF est rangé dans Téléchargements, puis ouvert
            WebviewWindowBuilder::new(app, "principale", WebviewUrl::App("index.html".into()))
                .title("EdgesLab")
                .decorations(false)
                .inner_size(1380.0, 880.0)
                .min_inner_size(900.0, 600.0)
                .center()
                .maximized(true)
                .visible(false)
                .on_page_load(|fenetre, charge| {
                    journal(&format!("page {:?} {}", charge.event(), charge.url()));
                    // montrée une fois la première page dessinée : une seule apparition, déjà à sa taille finale
                    if matches!(charge.event(), tauri::webview::PageLoadEvent::Finished) && !fenetre.is_visible().unwrap_or(true) {
                        let _ = fenetre.show();
                    }
                })
                .on_download(|_, evenement| {
                    match evenement {
                        DownloadEvent::Requested { url, destination } => {
                            let nom = url
                                .path_segments()
                                .and_then(|mut s| s.next_back().map(String::from))
                                .filter(|n| !n.is_empty())
                                .unwrap_or_else(|| "edgeslab".into());
                            let nom = if nom == "rapport.pdf" {
                                format!("edgeslab-rapport-{}.pdf", horodatage())
                            } else {
                                nom
                            };
                            *destination = dossier_telechargements().join(nom);
                        }
                        DownloadEvent::Finished { path: Some(p), success: true, .. } => {
                            let _ = Command::new("xdg-open").arg(p).spawn();
                        }
                        _ => {}
                    }
                    true
                })
                // liens vers Hugging Face, interface d'un edge (window.open, target=_blank) : la vue de l'application ne
                // sait pas ouvrir de fenêtre, ils s'ouvrent dans le navigateur du PC
                .on_new_window(|url, _| {
                    let _ = Command::new("xdg-open").arg(url.as_str()).spawn();
                    tauri::webview::NewWindowResponse::Deny
                })
                .on_navigation(|url| {
                    let interne = matches!(url.host_str(), Some("127.0.0.1") | Some("localhost") | Some("tauri.localhost") | None)
                        || url.scheme() == "tauri";
                    if !interne {
                        let _ = Command::new("xdg-open").arg(url.as_str()).spawn();
                    }
                    interne
                })
                .build()?;
            // micro (dictée avec Whisper) : WebKitGTK refuse l'accès sans réponse de l'application ; on l'accorde
            #[cfg(target_os = "linux")]
            if let Some(fenetre) = app.get_webview_window("principale") {
                let _ = fenetre.with_webview(|vue| {
                    use webkit2gtk::{PermissionRequestExt, SettingsExt, UserMediaPermissionRequest, WebViewExt};
                    use webkit2gtk::glib::prelude::*;
                    let v = vue.inner();
                    if let Some(reglages) = WebViewExt::settings(&v) {
                        reglages.set_enable_media_stream(true);
                        reglages.set_enable_webrtc(true);
                        // défilement à la molette progressif (sinon WebKitGTK saute par crans selon le réglage du bureau)
                        reglages.set_enable_smooth_scrolling(true);
                    }
                    v.connect_permission_request(|_, demande| {
                        if demande.is::<UserMediaPermissionRequest>() {
                            demande.allow();
                            return true;
                        }
                        false
                    });
                });
            }
            let h = app.handle().clone();
            thread::spawn(move || demarrer(h));
            Ok(())
        })
        .on_window_event(|fenetre, evenement| {
            if let WindowEvent::CloseRequested { api, .. } = evenement {
                api.prevent_close();
                let h = fenetre.app_handle().clone();
                thread::spawn(move || fermeture(h));
            }
        })
        .run(tauri::generate_context!())
        .expect("EdgesLab n'a pas pu démarrer");
}
