# base SQLite du PC : appareils, modèles stockés, discussions, tâches (tests), mesures.
# Une seule connexion par opération (SQLite gère très bien ce cas, et FastAPI peut
# appeler depuis plusieurs fils). Les données détaillées sont en JSON dans une colonne.
import json
import sqlite3
import time
import uuid
from contextlib import contextmanager
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS comptes (                 -- clés d'accès saisies par l'utilisateur (Tailscale, Hugging Face...)
    service TEXT PRIMARY KEY,
    jeton TEXT NOT NULL,
    maj REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS requetes_servies (          -- requêtes reçues par « Servir EdgesLab » (/v1), pour la page d'analyse
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client TEXT, origine TEXT, chemin TEXT, modele TEXT, statut INTEGER,
    n_prompt INTEGER, n_gen INTEGER, ttft REAL, duree REAL, ecriture REAL, cree REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS i_requetes_servies ON requetes_servies(cree);
CREATE TABLE IF NOT EXISTS reglages_app (            -- paramètres de l'application elle-même (page Paramètres)
    cle TEXT PRIMARY KEY,
    valeur TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS groupes (                 -- groupes d'edges (mode « repartir » : chaque requête va au meilleur edge)
    id TEXT PRIMARY KEY,
    nom TEXT NOT NULL,
    mode TEXT NOT NULL,
    membres TEXT NOT NULL DEFAULT '[]',
    cree REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS appareils (
    id TEXT PRIMARY KEY,
    nom TEXT NOT NULL,
    statut TEXT NOT NULL DEFAULT 'approuve',     -- approuve (ajouté depuis le PC)
    code TEXT,
    jeton TEXT,
    materiel TEXT NOT NULL DEFAULT '{}',
    connexion TEXT,                               -- JSON : hote, port, utilisateur, cle_hote, nom_mdns, via
    moteur TEXT,                                  -- JSON : moteur choisi, essayé sur l'appareil
    rendement REAL,
    cree REAL NOT NULL,
    vu REAL
);
CREATE TABLE IF NOT EXISTS modeles (
    id TEXT PRIMARY KEY,               -- depot:format
    depot TEXT NOT NULL,
    format TEXT NOT NULL,
    fichiers TEXT NOT NULL,            -- JSON : chemins relatifs dans le stock du PC
    projecteur TEXT,
    brouillon TEXT,                    -- JSON : petit modèle brouillon (décodage spéculatif), téléchargé à côté
    taille_octets INTEGER NOT NULL,
    architecture TEXT NOT NULL DEFAULT '{}',
    categorie TEXT,
    origine TEXT NOT NULL DEFAULT 'huggingface',  -- huggingface | fabrique
    perplexite REAL,
    cree REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS installations (
    appareil TEXT NOT NULL,
    modele TEXT NOT NULL,
    cree REAL NOT NULL,
    PRIMARY KEY (appareil, modele)
);
CREATE TABLE IF NOT EXISTS discussions (
    id TEXT PRIMARY KEY,
    appareil TEXT NOT NULL,
    modele TEXT NOT NULL,
    titre TEXT NOT NULL DEFAULT '',
    reglages TEXT NOT NULL DEFAULT '{}',
    cree REAL NOT NULL,
    modifie REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    discussion TEXT NOT NULL,
    role TEXT NOT NULL,
    contenu TEXT NOT NULL,
    mesures TEXT,
    cree REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS taches (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,               -- test | telechargement | envoi | quantification | qualite | discussion
    sous_type TEXT,
    appareil TEXT,
    modele TEXT,
    etat TEXT NOT NULL,               -- en_cours | termine | erreur | annule
    progression REAL NOT NULL DEFAULT 0,
    message TEXT,
    parametres TEXT NOT NULL DEFAULT '{}',
    resultat TEXT,
    cree REAL NOT NULL,
    fini REAL
);
CREATE TABLE IF NOT EXISTS observations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    appareil TEXT NOT NULL,
    modele TEXT NOT NULL,
    reglages TEXT NOT NULL,
    estime_octets INTEGER,
    mesure_octets INTEGER,
    vitesse_estimee REAL,
    vitesse_mesuree REAL,
    detail TEXT,
    cree REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS vitesses (                -- vitesses mesurées à chaque réponse : calibrage (roofline) et dérives (anomalies)
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    appareil TEXT NOT NULL,
    modele TEXT NOT NULL,
    ecriture REAL,
    prefill REAL,
    n_gen INTEGER,
    n_prompt INTEGER,
    temp_c REAL,
    degrade INTEGER NOT NULL DEFAULT 0,   -- mémoire pleine, bridage ou moteur tué pendant la mesure : ne sert pas au calibrage
    reparti INTEGER NOT NULL DEFAULT 0,
    moteur TEXT,                          -- variante:version de llama.cpp (dérive après une mise à jour)
    couches TEXT,                         -- découpage : couches de chaque edge (« id:24,id:4 »), pour le réglage mesuré
    cree REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS reglages_appliques (      -- réglages recommandés par l'auto-optimisation, appliqués par l'utilisateur
    appareil TEXT NOT NULL,
    modele TEXT NOT NULL,
    reglages TEXT NOT NULL,
    gain_pct REAL,
    cree REAL NOT NULL,
    PRIMARY KEY (appareil, modele)
);
CREATE TABLE IF NOT EXISTS connexions (             -- machines du réseau qui font tourner leur propre moteur (llama.cpp, Ollama...)
    id TEXT PRIMARY KEY,
    nom TEXT NOT NULL,
    url TEXT NOT NULL,                    -- adresse de base, ex. http://192.168.1.30:8080
    type TEXT NOT NULL,                   -- openai | ollama
    cle TEXT,                             -- clé API, si le serveur en demande une
    genre TEXT NOT NULL DEFAULT 'pc',     -- logo : pc | portable | jetson | raspberry | pro
    actif INTEGER NOT NULL DEFAULT 1,
    masques TEXT NOT NULL DEFAULT '[]',   -- JSON : modèles cachés dans EdgesLab
    infos TEXT NOT NULL DEFAULT '{}',     -- JSON : moteur, version, accélération, modèles, latence (dernière vérification)
    cree REAL NOT NULL,
    vu REAL
);
CREATE TABLE IF NOT EXISTS requetes_connexions (    -- chaque requête envoyée à une connexion : vitesse et anatomie
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    connexion TEXT NOT NULL,
    modele TEXT NOT NULL,
    origine TEXT NOT NULL,                -- discussion | benchmark | api
    n_prompt INTEGER,
    n_gen INTEGER,
    ttft REAL,
    ecriture REAL,
    reseau REAL,
    attente REAL,
    prefill REAL,
    generation REAL,
    erreur TEXT,
    cree REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS retours (                -- notes données aux réponses : données pour spécialiser les modèles
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    message INTEGER UNIQUE,              -- message noté (il peut disparaître ensuite : relance, discussion supprimée)
    discussion TEXT,
    modele TEXT,
    appareil TEXT,
    note INTEGER NOT NULL DEFAULT 0,     -- 1 bonne réponse, -1 mauvaise, 0 sans avis (seulement corrigée)
    correction TEXT,                     -- la bonne réponse écrite par l'utilisateur
    conversation TEXT NOT NULL,          -- copie [{role, content}] jusqu'à la réponse notée incluse
    cree REAL NOT NULL,
    modifie REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS collections (            -- ensembles de documents que les modèles peuvent consulter (RAG)
    id TEXT PRIMARY KEY,
    nom TEXT NOT NULL,
    systeme INTEGER NOT NULL DEFAULT 0,  -- 1 : tenue par EdgesLab (Mémoire : réponses notées bonnes ou corrigées)
    cree REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    collection TEXT NOT NULL,
    nom TEXT NOT NULL,
    titre TEXT,
    taille INTEGER,
    morceaux INTEGER NOT NULL DEFAULT 0,
    etat TEXT NOT NULL DEFAULT 'indexation',   -- indexation | pret | erreur
    erreur TEXT,
    modele TEXT,                          -- modèle d'embeddings qui a fait les vecteurs
    cree REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS morceaux (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    document INTEGER NOT NULL,
    collection TEXT NOT NULL,
    rang INTEGER NOT NULL,
    texte TEXT NOT NULL,
    vecteur BLOB NOT NULL,                -- float32, normé
    modele TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS entrainements (          -- atelier d'entraînement (MiniMind) : un passage = un modèle
    id TEXT PRIMARY KEY,
    nom TEXT NOT NULL,
    methode TEXT NOT NULL,               -- lora | sft | dpo
    exemples INTEGER,
    demande TEXT,                        -- réglages envoyés à l'atelier
    etat TEXT NOT NULL DEFAULT 'attente', -- attente | en_cours | termine | erreur | annule
    erreur TEXT,
    courbe TEXT,                         -- [[pas, perte]]
    resultat TEXT,                       -- essai avant / après, durée, taille du GGUF
    modele TEXT,                         -- modèle rangé dans le stock
    tache TEXT,
    cree REAL NOT NULL,
    fini REAL
);
CREATE TABLE IF NOT EXISTS lignees (               -- versions successives d'un même modèle entraîné (même nom)
    id TEXT PRIMARY KEY,                 -- nom court : « assistant-edgeslab »
    nom TEXT NOT NULL,
    methode TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'retours', -- retours | fichier : d'où viennent les données de départ
    source_modele TEXT,                  -- retours d'un seul modèle (sinon tous)
    servi TEXT,                          -- version utilisée par « Essayer » et par l'API sous le nom court
    seuil INTEGER NOT NULL DEFAULT 10,   -- nouveaux retours à partir desquels un nouvel entraînement est proposé
    derniere REAL,                       -- début du dernier entraînement : les retours d'après sont « nouveaux »
    cree REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS morceaux_collection ON morceaux(collection);
CREATE INDEX IF NOT EXISTS requetes_connexions_c ON requetes_connexions(connexion, cree);
CREATE INDEX IF NOT EXISTS vitesses_appareil ON vitesses(appareil, cree);
CREATE INDEX IF NOT EXISTS messages_discussion ON messages(discussion);
CREATE INDEX IF NOT EXISTS taches_appareil ON taches(appareil, cree);
"""

CHAMPS_JSON = {"membres", "connexion", "moteur", "materiel", "fichiers", "architecture", "reglages", "mesures", "parametres", "resultat", "projecteur", "brouillon", "detail", "masques", "infos", "courbe", "demande"}


class Stockage:
    def __init__(self, chemin):
        self.chemin = Path(chemin)
        self.chemin.parent.mkdir(parents=True, exist_ok=True)
        with self._c() as c:
            c.executescript(SCHEMA)
            # bases créées par la version 0.1 (liaison par WebSocket) : colonnes ajoutées
            colonnes = {r[1] for r in c.execute("PRAGMA table_info(appareils)")}
            for col in ("connexion", "moteur"):
                if col not in colonnes:
                    c.execute(f"ALTER TABLE appareils ADD COLUMN {col} TEXT")
            # version 1.12.0 : les dépôts GGUF de modèles d'embeddings sans tâche Hugging Face étaient rangés en « texte »
            c.execute("UPDATE modeles SET categorie='embeddings' WHERE categorie='texte' AND lower(id) LIKE '%embed%'")
            # version 1.14.0 : chaque entraînement appartient à une lignée (versions d'un même modèle)
            if "lignee" not in {r[1] for r in c.execute("PRAGMA table_info(entrainements)")}:
                c.execute("ALTER TABLE entrainements ADD COLUMN lignee TEXT")
            # version 1.1 : détail de chaque observation (estimé, rapporté par llama.cpp, mesuré)
            if "detail" not in {r[1] for r in c.execute("PRAGMA table_info(observations)")}:
                c.execute("ALTER TABLE observations ADD COLUMN detail TEXT")
            # version 1.9.10 : moteur (variante et version de llama.cpp) de chaque vitesse : une dérive datée d'une mise à jour
            if "moteur" not in {r[1] for r in c.execute("PRAGMA table_info(vitesses)")}:
                c.execute("ALTER TABLE vitesses ADD COLUMN moteur TEXT")
            # version 1.10.7 : couches de chaque edge d'un découpage, pour comparer les répartitions mesurées
            if "couches" not in {r[1] for r in c.execute("PRAGMA table_info(vitesses)")}:
                c.execute("ALTER TABLE vitesses ADD COLUMN couches TEXT")
            # version 1.9.4 : brouillon du décodage spéculatif
            if "brouillon" not in {r[1] for r in c.execute("PRAGMA table_info(modeles)")}:
                c.execute("ALTER TABLE modeles ADD COLUMN brouillon TEXT")

    # --- comptes et clés : le jeton ne sort jamais de cette base (l'interface n'en reçoit que la fin, masquée) ---
    def jeton_compte(self, service):
        r = self._un("SELECT jeton FROM comptes WHERE service=?", (service,))
        return r["jeton"] if r else None

    def comptes(self):
        return {r["service"]: r["maj"] for r in self._tous("SELECT service, maj FROM comptes")}

    def enregistrer_compte(self, service, jeton, t):
        self._inserer("comptes", {"service": service, "jeton": jeton, "maj": t})

    def retirer_compte(self, service):
        with self._c() as c:
            c.execute("DELETE FROM comptes WHERE service=?", (service,))

    def groupes(self):
        return self._tous("SELECT * FROM groupes ORDER BY cree")

    def groupe(self, id_):
        return self._un("SELECT * FROM groupes WHERE id=?", (id_,))

    def enregistrer_groupe(self, id_, nom, mode, membres):
        ancien = self.groupe(id_)
        self._inserer("groupes", {"id": id_, "nom": nom, "mode": mode, "membres": membres,
                                  "cree": ancien["cree"] if ancien else time.time()})

    def supprimer_groupe(self, id_):
        with self._c() as c:
            c.execute("DELETE FROM groupes WHERE id=?", (id_,))

    def reglage(self, cle, defaut=None):
        r = self._un("SELECT valeur FROM reglages_app WHERE cle=?", (cle,))
        return json.loads(r["valeur"]) if r else defaut

    def definir_reglage(self, cle, valeur):
        self._inserer("reglages_app", {"cle": cle, "valeur": json.dumps(valeur)})

    # --- requêtes servies (Servir EdgesLab) ---
    def ajouter_requete_servie(self, **r):
        self._inserer("requetes_servies", r)

    def requetes_servies(self, depuis=0, limite=20000):
        with self._c() as c:
            return [dict(x) for x in c.execute("SELECT * FROM requetes_servies WHERE cree>=? ORDER BY cree DESC LIMIT ?", (depuis, limite))]

    # --- connexions (machines du réseau avec leur propre moteur) ---
    def connexions(self):
        return self._tous("SELECT * FROM connexions ORDER BY cree")

    def connexion(self, id_):
        return self._un("SELECT * FROM connexions WHERE id=?", (id_,))

    def ajouter_connexion(self, **champs):
        self._inserer("connexions", {"cree": time.time(), **champs})

    def modifier_connexion(self, id_, **champs):
        self._modifier("connexions", id_, champs)

    def supprimer_connexion(self, id_):
        with self._c() as c:
            c.execute("DELETE FROM connexions WHERE id=?", (id_,))
            c.execute("DELETE FROM requetes_connexions WHERE connexion=?", (id_,))

    def ajouter_requete_connexion(self, **champs):
        self._inserer("requetes_connexions", {"cree": time.time(), **champs})

    def requetes_connexion(self, id_, depuis=0, limite=5000):
        return self._tous("SELECT * FROM requetes_connexions WHERE connexion=? AND cree>=? ORDER BY cree DESC LIMIT ?",
                          (id_, depuis, limite))

    @contextmanager
    def _c(self):
        c = sqlite3.connect(self.chemin, timeout=10)
        c.row_factory = sqlite3.Row
        c.execute("PRAGMA journal_mode=WAL")
        try:
            yield c
            c.commit()
        finally:
            c.close()

    @staticmethod
    def _ligne(r):
        if r is None:
            return None
        d = dict(r)
        for k in CHAMPS_JSON & d.keys():
            if isinstance(d[k], str):
                try:
                    d[k] = json.loads(d[k])
                except ValueError:
                    pass
        return d

    @staticmethod
    def _valeur(k, v):
        return json.dumps(v) if k in CHAMPS_JSON and not isinstance(v, str) and v is not None else v

    def _tous(self, sql, args=()):
        with self._c() as c:
            return [self._ligne(r) for r in c.execute(sql, args)]

    def _un(self, sql, args=()):
        with self._c() as c:
            return self._ligne(c.execute(sql, args).fetchone())

    def _inserer(self, table, champs):
        cles = list(champs)
        with self._c() as c:
            c.execute(f"INSERT OR REPLACE INTO {table} ({','.join(cles)}) VALUES ({','.join('?' * len(cles))})",
                      [self._valeur(k, champs[k]) for k in cles])

    def _modifier(self, table, id_, champs, cle="id"):
        if not champs:
            return
        with self._c() as c:
            c.execute(f"UPDATE {table} SET {', '.join(f'{k}=?' for k in champs)} WHERE {cle}=?",
                      [self._valeur(k, v) for k, v in champs.items()] + [id_])

    # --- appareils ----------------------------------------------------------------------
    def appareils(self):
        return self._tous("SELECT * FROM appareils WHERE statut != 'refuse' ORDER BY cree")

    def appareil(self, id_):
        return self._un("SELECT * FROM appareils WHERE id=?", (id_,))

    def enregistrer_appareil(self, id_, **champs):
        if self.appareil(id_):
            self._modifier("appareils", id_, champs)
        else:
            self._inserer("appareils", {"id": id_, "cree": time.time(), **champs})

    def supprimer_appareil(self, id_):
        with self._c() as c:
            c.execute("DELETE FROM appareils WHERE id=?", (id_,))
            c.execute("DELETE FROM installations WHERE appareil=?", (id_,))

    # --- modèles du stock du PC ---------------------------------------------------------
    def modeles(self):
        return self._tous("SELECT * FROM modeles ORDER BY cree DESC")

    def modele(self, id_):
        return self._un("SELECT * FROM modeles WHERE id=?", (id_,))

    def ajouter_modele(self, **champs):
        self._inserer("modeles", {"cree": time.time(), **champs})

    def modifier_modele(self, id_, **champs):
        self._modifier("modeles", id_, champs)

    def supprimer_modele(self, id_):
        with self._c() as c:
            c.execute("DELETE FROM modeles WHERE id=?", (id_,))
            c.execute("DELETE FROM installations WHERE modele=?", (id_,))

    def installations(self, appareil=None):
        if appareil:
            return self._tous("SELECT * FROM installations WHERE appareil=?", (appareil,))
        return self._tous("SELECT * FROM installations")

    def installer(self, appareil, modele):
        self._inserer("installations", {"appareil": appareil, "modele": modele, "cree": time.time()})

    def desinstaller(self, appareil, modele):
        with self._c() as c:
            c.execute("DELETE FROM installations WHERE appareil=? AND modele=?", (appareil, modele))

    # --- discussions --------------------------------------------------------------------
    def discussions(self, appareil=None, limite=100, vides_depuis=None):
        """vides_depuis : ne garder une discussion sans message que si elle a été créée après cet instant
        (celle qu'on vient d'ouvrir) ; None : toutes."""
        filtre, args = [], []
        if appareil:
            filtre.append("appareil=?"); args.append(appareil)
        if vides_depuis is not None:
            filtre.append("(cree > ? OR EXISTS (SELECT 1 FROM messages m WHERE m.discussion=discussions.id))")
            args.append(vides_depuis)
        ou = f"WHERE {' AND '.join(filtre)} " if filtre else ""
        return self._tous(f"SELECT * FROM discussions {ou}ORDER BY modifie DESC LIMIT ?", (*args, limite))

    def supprimer_discussions_vides(self, avant):
        """Discussions jamais commencées (aucun message), créées avant cet instant."""
        with self._c() as c:
            c.execute("DELETE FROM discussions WHERE cree < ? AND NOT EXISTS "
                      "(SELECT 1 FROM messages m WHERE m.discussion=discussions.id)", (avant,))

    def discussion(self, id_):
        d = self._un("SELECT * FROM discussions WHERE id=?", (id_,))
        if d:
            d["messages"] = self._tous("SELECT * FROM messages WHERE discussion=? ORDER BY id", (id_,))
            notes = {r["message"]: {"note": r["note"], "correction": r["correction"]}
                     for r in self._tous("SELECT message, note, correction FROM retours WHERE discussion=?", (id_,))}
            for m in d["messages"]:
                m["retour"] = notes.get(m["id"])
        return d

    def creer_discussion(self, appareil, modele, reglages, titre=""):
        id_ = uuid.uuid4().hex[:12]
        t = time.time()
        self._inserer("discussions", {"id": id_, "appareil": appareil, "modele": modele, "titre": titre,
                                      "reglages": reglages, "cree": t, "modifie": t})
        return id_

    def modifier_discussion(self, id_, **champs):
        self._modifier("discussions", id_, {**champs, "modifie": time.time()})

    def supprimer_discussion(self, id_):
        with self._c() as c:
            c.execute("DELETE FROM discussions WHERE id=?", (id_,))
            c.execute("DELETE FROM messages WHERE discussion=?", (id_,))

    # --- retours : notes et corrections, gardées même si la discussion disparaît -----------------
    def noter_message(self, message, note, correction=None):
        """Note une réponse. La conversation est copiée maintenant : relancer la réponse ou supprimer la discussion
        n'efface pas les données. Sans note ni correction, le retour est retiré. Renvoie le retour ou None."""
        m = self._un("SELECT * FROM messages WHERE id=?", (message,))
        if not m or m["role"] != "assistant":
            raise KeyError(message)
        correction = (correction or "").strip() or None
        with self._c() as c:
            if not note and not correction:
                c.execute("DELETE FROM retours WHERE message=?", (message,))
                return None
            d = self._un("SELECT * FROM discussions WHERE id=?", (m["discussion"],)) or {}
            fil = self._tous("SELECT role, contenu FROM messages WHERE discussion=? AND id<=? ORDER BY id",
                             (m["discussion"], message))
            conversation = json.dumps([{"role": x["role"], "content": x["contenu"]} for x in fil], ensure_ascii=False)
            t = time.time()
            c.execute("""INSERT INTO retours (message, discussion, modele, appareil, note, correction, conversation, cree, modifie)
                         VALUES (?,?,?,?,?,?,?,?,?)
                         ON CONFLICT(message) DO UPDATE SET note=excluded.note, correction=excluded.correction,
                         conversation=excluded.conversation, modifie=excluded.modifie""",
                      (message, m["discussion"], d.get("modele"), d.get("appareil"), int(note or 0), correction, conversation, t, t))
        return self.retour_message(message)

    def retour_message(self, message):
        return self._decoder_retour(self._un("SELECT * FROM retours WHERE message=?", (message,)))

    def retours(self, modele=None):
        sql, args = "SELECT * FROM retours", ()
        if modele:
            sql, args = sql + " WHERE modele=?", (modele,)
        return [self._decoder_retour(r) for r in self._tous(sql + " ORDER BY modifie DESC", args)]

    def supprimer_retour(self, id_):
        with self._c() as c:
            c.execute("DELETE FROM retours WHERE id=?", (id_,))

    @staticmethod
    def _decoder_retour(r):
        if r:
            r["conversation"] = json.loads(r["conversation"])
        return r

    # --- connaissances : collections de documents découpés en morceaux vectorisés ---------------------------
    def collections(self):
        cs = self._tous("SELECT * FROM collections ORDER BY systeme DESC, cree")
        for c_ in cs:
            c_["documents"] = self._tous("SELECT id, nom, titre, taille, morceaux, etat, erreur, modele, cree FROM documents "
                                         "WHERE collection=? ORDER BY cree DESC", (c_["id"],))
        return cs

    def collection(self, id_):
        return next((c_ for c_ in self.collections() if c_["id"] == id_), None)

    def creer_collection(self, nom):
        id_ = uuid.uuid4().hex[:12]
        self._inserer("collections", {"id": id_, "nom": nom, "systeme": 0, "cree": time.time()})
        return id_

    def assurer_collection(self, id_, nom, systeme=False):
        with self._c() as c:
            c.execute("INSERT OR IGNORE INTO collections (id, nom, systeme, cree) VALUES (?,?,?,?)",
                      (id_, nom, int(systeme), time.time()))

    def renommer_collection(self, id_, nom):
        with self._c() as c:
            c.execute("UPDATE collections SET nom=? WHERE id=? AND systeme=0", (nom, id_))

    def supprimer_collection(self, id_):
        with self._c() as c:
            c.execute("DELETE FROM collections WHERE id=?", (id_,))
            c.execute("DELETE FROM documents WHERE collection=?", (id_,))
            c.execute("DELETE FROM morceaux WHERE collection=?", (id_,))

    def ajouter_document(self, collection, nom, taille, titre=None):
        with self._c() as c:
            return c.execute("INSERT INTO documents (collection, nom, titre, taille, cree) VALUES (?,?,?,?,?)",
                             (collection, nom, titre, taille, time.time())).lastrowid

    def document(self, id_):
        return self._un("SELECT * FROM documents WHERE id=?", (id_,))

    def modifier_document(self, id_, **champs):
        with self._c() as c:
            c.execute(f"UPDATE documents SET {', '.join(f'{k}=?' for k in champs)} WHERE id=?", (*champs.values(), id_))

    def enregistrer_morceaux(self, document, morceaux, modele):
        """morceaux : [(texte, vecteur en octets)] ; remplace ceux du document et le met à l'état « pret »."""
        with self._c() as c:
            col = c.execute("SELECT collection FROM documents WHERE id=?", (document,)).fetchone()
            if not col:
                return
            c.execute("DELETE FROM morceaux WHERE document=?", (document,))
            c.executemany("INSERT INTO morceaux (document, collection, rang, texte, vecteur, modele) VALUES (?,?,?,?,?,?)",
                          [(document, col[0], i, t, v, modele) for i, (t, v) in enumerate(morceaux)])
            c.execute("UPDATE documents SET morceaux=?, etat='pret', erreur=NULL, modele=? WHERE id=?",
                      (len(morceaux), modele, document))

    def morceaux(self, collections):
        if not collections:
            return []
        q = ",".join("?" * len(collections))
        with self._c() as c:
            return [dict(r) for r in c.execute(
                f"SELECT m.id, m.document, m.collection, m.rang, m.texte, m.vecteur, m.modele, d.nom AS document_nom "
                f"FROM morceaux m JOIN documents d ON d.id=m.document WHERE m.collection IN ({q})", list(collections))]

    def supprimer_document(self, id_):
        with self._c() as c:
            c.execute("DELETE FROM documents WHERE id=?", (id_,))
            c.execute("DELETE FROM morceaux WHERE document=?", (id_,))

    def supprimer_document_nomme(self, collection, nom):
        for d in self._tous("SELECT id FROM documents WHERE collection=? AND nom=?", (collection, nom)):
            self.supprimer_document(d["id"])

    # --- atelier d'entraînement ---------------------------------------------------------------------------
    def creer_entrainement(self, id_, nom, methode, exemples, demande):
        self._inserer("entrainements", {"id": id_, "nom": nom, "methode": methode, "exemples": exemples,
                                        "demande": demande, "etat": "attente", "cree": time.time()})

    def entrainement(self, id_):
        return self._un("SELECT * FROM entrainements WHERE id=?", (id_,))

    def entrainements(self):
        return self._tous("SELECT * FROM entrainements ORDER BY cree DESC")

    def modifier_entrainement(self, id_, **champs):
        self._modifier("entrainements", id_, champs)

    def lignee(self, id_):
        return self._un("SELECT * FROM lignees WHERE id=?", (id_,))

    def lignees(self):
        return self._tous("SELECT * FROM lignees ORDER BY cree")

    def creer_lignee(self, **champs):
        self._inserer("lignees", {"cree": time.time(), **champs})

    def modifier_lignee(self, id_, **champs):
        self._modifier("lignees", id_, champs)

    def supprimer_entrainement(self, id_):
        with self._c() as c:
            c.execute("DELETE FROM entrainements WHERE id=?", (id_,))

    def supprimer_message(self, id_):
        with self._c() as c:
            c.execute("DELETE FROM messages WHERE id=?", (id_,))

    def ajouter_message(self, discussion, role, contenu, mesures=None):
        with self._c() as c:
            cur = c.execute("INSERT INTO messages (discussion, role, contenu, mesures, cree) VALUES (?,?,?,?,?)",
                            (discussion, role, contenu, json.dumps(mesures) if mesures else None, time.time()))
            c.execute("UPDATE discussions SET modifie=? WHERE id=?", (time.time(), discussion))
            return cur.lastrowid

    # --- tâches -------------------------------------------------------------------------
    def taches(self, appareil=None, type_=None, limite=100):
        sql, args = "SELECT * FROM taches WHERE 1=1", []
        if appareil:
            sql += " AND appareil=?"
            args.append(appareil)
        if type_:
            sql += " AND type=?"
            args.append(type_)
        return self._tous(sql + " ORDER BY cree DESC LIMIT ?", (*args, limite))

    def taches_recentes(self, n=30):
        """Les dernières tâches, plus les derniers tests et ajouts : les discussions, nombreuses, les chassaient."""
        liste = self.taches(limite=n) + self.taches(type_="test", limite=n) + self.taches(type_="ajout", limite=5)
        return sorted({t["id"]: t for t in liste}.values(), key=lambda t: -t["cree"])

    def tache(self, id_):
        return self._un("SELECT * FROM taches WHERE id=?", (id_,))

    def creer_tache(self, type_, sous_type=None, appareil=None, modele=None, parametres=None):
        id_ = uuid.uuid4().hex[:12]
        self._inserer("taches", {"id": id_, "type": type_, "sous_type": sous_type, "appareil": appareil,
                                 "modele": modele, "etat": "en_cours", "progression": 0,
                                 "parametres": parametres or {}, "cree": time.time()})
        return id_

    def modifier_tache(self, id_, **champs):
        if champs.get("etat") in ("termine", "erreur", "annule"):
            champs.setdefault("fini", time.time())
        self._modifier("taches", id_, champs)

    def interrompre_taches_orphelines(self):
        # au redémarrage du PC, une tâche "en cours" ne peut plus se terminer
        with self._c() as c:
            c.execute("UPDATE taches SET etat='erreur', message='interrompue par un redémarrage', fini=? "
                      "WHERE etat='en_cours'", (time.time(),))

    # --- observations (estimation contre mesure) -----------------------------------------
    def ajouter_observation(self, **champs):
        self._inserer("observations", {"cree": time.time(), **champs})

    def observations(self, appareil=None, limite=500):
        if appareil:
            return self._tous("SELECT * FROM observations WHERE appareil=? ORDER BY cree DESC LIMIT ?", (appareil, limite))
        return self._tous("SELECT * FROM observations ORDER BY cree DESC LIMIT ?", (limite,))

    def ajouter_vitesse(self, **champs):
        self._inserer("vitesses", {"cree": time.time(), **champs})

    def vitesses_recentes(self, limite=2000):
        """Vitesses mesurées à chaque réponse, tous appareils, les plus récentes d'abord."""
        return self._tous("SELECT * FROM vitesses ORDER BY cree DESC LIMIT ?", (limite,))

    def vitesses(self, appareil, limite=200, modele=None):
        """Dernières vitesses mesurées de l'appareil, la plus récente en premier."""
        if modele:
            return self._tous("SELECT * FROM vitesses WHERE appareil=? AND modele=? ORDER BY cree DESC LIMIT ?", (appareil, modele, limite))
        return self._tous("SELECT * FROM vitesses WHERE appareil=? ORDER BY cree DESC LIMIT ?", (appareil, limite))

    def oublier_vitesses(self, appareil, modele):
        """Recalibration demandée : les vitesses d'un modèle sur un appareil sont effacées pour être remesurées."""
        with self._c() as c:
            c.execute("DELETE FROM vitesses WHERE appareil=? AND modele=?", (appareil, modele))

    def appliquer_reglages(self, appareil, modele, reglages, gain_pct=None):
        self._inserer("reglages_appliques", {"appareil": appareil, "modele": modele, "reglages": reglages,
                                             "gain_pct": gain_pct, "cree": time.time()})

    def reglages_appliques(self, appareil, modele=None):
        """Un modèle : ses réglages appliqués (ou None). Sans modèle : la liste pour l'appareil."""
        if modele is None:
            return self._tous("SELECT * FROM reglages_appliques WHERE appareil=? ORDER BY cree DESC", (appareil,))
        return self._un("SELECT * FROM reglages_appliques WHERE appareil=? AND modele=?", (appareil, modele))

    def retirer_reglages(self, appareil, modele):
        with self._c() as c:
            c.execute("DELETE FROM reglages_appliques WHERE appareil=? AND modele=?", (appareil, modele))

    def surcout_moteur(self, appareil, acceleration=None):
        """Surcoût du moteur MESURÉ sur cet appareil : mémoire mesurée moins les tampons rapportés
        par llama.cpp (processus, tokenizer, contexte du pilote GPU). Médiane des 10 derniers
        lancements, pour la même accélération ; None tant qu'il n'y a pas de mesure."""
        valeurs = []
        for o in self.observations(appareil, limite=50):
            d = o.get("detail") or {}
            if not d.get("surcout_mesure") or (acceleration and d.get("acceleration") != acceleration):
                continue
            valeurs.append(d["surcout_mesure"])
            if len(valeurs) == 10:
                break
        if not valeurs:
            return None
        valeurs.sort()
        return int(valeurs[len(valeurs) // 2])
