# Flood Cloud: configurazione del cloud per la produzione

Documento operativo per chi configura il cloud (GCP, GKE, Secret Manager, MongoDB Atlas, DNS/Gateway, GitHub) in modo che tutti i componenti girino in produzione. Si legge dall'alto in basso e si esegue nell'ordine indicato.

Regole del documento:

- **Nessun valore reale** (stringhe di connessione, chiavi, password) compare qui né deve finire nel repository, nei log di CI o in chat. I segnaposto sono scritti `<COSI>`.
- Ogni nome (variabile, secret, risorsa Kubernetes) è preso dai file del repository: workflow in `.github/workflows/`, manifest in `*/k8s/`, `*/.env.example`. Ciò che il repository non permette di sapere è nella sezione 10 «Da decidere / da chiedere».
- Le sezioni 5, 6 e 7 sono il cuore del rilascio delle statistiche; le altre sono prerequisiti.

Convenzioni usate nei comandi:

```bash
export PROJECT=flood-software        # progetto GCP
export REGION=europe-west8           # regione del cluster e di Artifact Registry
export NS=flood-v2                   # namespace Kubernetes
```

---

## 1. Panoramica

Il repository è un monorepo con quattro componenti a rilascio indipendente (una pipeline per componente, filtrata sui propri percorsi).

| Componente | Cartella | Deployment / Service (namespace `flood-v2`) | Immagine (Artifact Registry) | Esposizione |
|---|---|---|---|---|
| Backend (API Node.js) | `backend/` | `flood-cloud-backend`, Service `flood-cloud-backend` (porta 80 → 3000), 1 replica | `flood-cloud-backend` | **Pubblica**: host `api-core.floodsoftware.cloud` via Gateway (`/v1`, `/public/v1`, `/mcp`, `/oauth`, 3 documenti `/.well-known/oauth-*`) |
| Backoffice (SPA Angular + server statico) | `backoffice/` | `flood-cloud-backoffice`, Service `flood-cloud-backoffice` (porta 80 → 8080), 1 replica | `flood-cloud-backoffice` | **Pubblica**: host `portal.floodsoftware.cloud` via Gateway |
| Stats service (statistiche e CRM, sola lettura) | `stats-service/` | `flood-cloud-stats-service`, Service `flood-cloud-stats-service` (porta 80 → 8080), 2 repliche | `flood-cloud-stats-service` | **Solo interna**: Service `ClusterIP` + NetworkPolicy, **nessun sottodominio**, nessun HTTPRoute |
| E-invoicing worker (invio fatture elettroniche) | `einvoicing-worker/` | `flood-cloud-einvoicing-worker`, nessun Service, 1 replica con strategia `Recreate` | `flood-cloud-einvoicing-worker` | Nessuna (solo sonda di liveness sulla 8080) |

Il **backend è l'unico ingresso**, comprese le statistiche (`/v1/groups/{groupId}/stats/*`), il server MCP (`/mcp`) e il server OAuth 2.1 dell'MCP (`/oauth` e i documenti di scoperta). Lo `stats-service` non ha mai un indirizzo pubblico: il backend lo chiama dentro il cluster con un token interno Ed25519 di 30 secondi legato alla singola richiesta.

```text
                      Internet
                         |
               flood-gateway (ns default, GKE L7 globale, IP flood-ip, certificati: mappa floodsoftware-cloud-map)
                 |                                   |
   portal.floodsoftware.cloud              api-core.floodsoftware.cloud
                 |                                   |   /v1 /public/v1 /mcp /oauth /.well-known/oauth-*
                 v                                   v
      flood-cloud-backoffice            flood-cloud-backend  ----(token Ed25519, http, ClusterIP)---->  flood-cloud-stats-service
      (server statico,                  (RW)       |                                                   (RO, NetworkPolicy:
       /config.json = API_BASE_URL)                |                                                    solo pod backend, porta 8080)
                                                   |                                                          |
                                                   v                                                          v
                                     MongoDB Atlas (nodi dati)                            MongoDB Atlas (nodo ANALYTICS, stessa stringa del backend)

      flood-cloud-einvoicing-worker  ---->  MongoDB Atlas (common, queue, database dei gruppi) + provider (Aruba)
```

Pipeline GitHub Actions (tutte in `.github/workflows/`, tutte con lo stesso schema: test, secret scanning, poi `deploy` solo su `main`):

| Workflow | Parte su push a `main` se cambia | Secret Manager (prefisso) | Secret Kubernetes creato |
|---|---|---|---|
| `backend.yml` | `backend/**` o il workflow | `flood-cloud-backend-` | `flood-cloud-backend-secrets` |
| `backoffice.yml` | `backoffice/**` o il workflow | nessuno (nessun segreto) | nessuno |
| `stats-service.yml` | `stats-service/**` o il workflow | `flood-cloud-stats-service-` | `flood-cloud-stats-service-secrets` |
| `einvoicing-worker.yml` | `einvoicing-worker/**` o il workflow | `flood-cloud-einvoicing-worker-` | `flood-cloud-einvoicing-worker-secrets` |

Sul branch `development` non parte nessuna pipeline. Sulle pull request verso `main` girano solo i test (il backend parte anche per modifiche a `stats-service/src/auth/**`). `workflow_dispatch` esegue i test e, solo se lanciato su `main`, anche il deploy.

---

## 2. Prerequisiti GCP / GKE

Valori fissati nei workflow e nei manifest (da non cambiare senza modificare anche i file):

| Cosa | Valore |
|---|---|
| Progetto GCP | `flood-software` |
| Cluster GKE | `flood-software` (regionale/zonale: `location` = `europe-west8`) |
| Namespace | `flood-v2` (creato a mano, **non** dalle pipeline) |
| Artifact Registry | `europe-west8-docker.pkg.dev/flood-software/floodsoftware/` (immagini `flood-cloud-<componente>:<SHA del commit>`) |
| Gateway condiviso | `flood-gateway`, namespace `default`, listener `http` (80) e `https`; classe `gke-l7-global-external-managed`, accetta route da ogni namespace |
| Host pubblici | `api-core.floodsoftware.cloud` (backend), `portal.floodsoftware.cloud` (backoffice) |
| Repository GitHub | `DemetraSolutions/flood-cloud` |

### 2.1 Cluster e namespace

```bash
gcloud container clusters get-credentials flood-software --location="${REGION}" --project="${PROJECT}"
kubectl get ns "${NS}" || kubectl create namespace "${NS}"
```

Il cluster deve avere:

1. **Workload Identity** abilitata (e `GKE_METADATA` sui node pool): serve al backend per il bucket dei media (vedi 2.4).
2. **Gateway API** gestita da GKE (classe `gke-l7-global-external-managed`) con `flood-gateway` già presente nel namespace `default`, con listener `http` e `https`. Le CRD `GCPBackendPolicy` e `HealthCheckPolicy` (`networking.gke.io/v1`) sono usate dai manifest di backend e backoffice.
3. **Applicazione delle NetworkPolicy** (vedi 2.2).

### 2.2 NetworkPolicy: requisito bloccante per lo stats-service

Anche il worker delle fatture ha una NetworkPolicy (`einvoicing-worker/k8s/networkpolicy.yaml`: nessun ingresso, uscita solo DNS, 443 e 27017 verso indirizzi pubblici) che, con la stessa stringa MongoDB del backend e la chiave privata delle credenziali nel pod, limita i movimenti laterali: senza applicazione delle NetworkPolicy non protegge nulla, come per lo stats-service.

Lo `stats-service` è protetto da `stats-service/k8s/networkpolicy.yaml` (ingress solo dai pod con etichetta `app.kubernetes.io/name: flood-cloud-backend`, TCP 8080; egress libero). **Se il cluster non applica le NetworkPolicy, la risorsa viene creata ma non protegge nulla**: il servizio sarebbe raggiungibile da qualsiasi pod del cluster (resterebbe la sola difesa del token firmato). Verifica prima del primo deploy:

```bash
gcloud container clusters describe flood-software --location="${REGION}" --project="${PROJECT}" \
  --format='value(networkConfig.datapathProvider,networkPolicy.enabled,networkPolicy.provider)'
```

- `ADVANCED_DATAPATH` = **Dataplane V2**: le NetworkPolicy sono applicate di serie (opzione preferita; non si può attivare su un cluster esistente, solo alla creazione).
- Altrimenti serve `networkPolicy.enabled=True` (provider `CALICO`) con il componente attivo anche sui nodi; abilitarlo su un cluster esistente può riavviare/ricreare i nodi: pianificarlo.
- Se non è nessuno dei due: **fermarsi** e decidere (sezione 10) prima di rilasciare lo `stats-service`.

La verifica funzionale (un pod non-backend non raggiunge il servizio) è nella sezione 8.

### 2.3 Artifact Registry

Il repository Docker `floodsoftware` deve esistere in `europe-west8` nel progetto `flood-software` (è quello usato anche dal legacy; le immagini del nuovo sistema hanno nomi distinti `flood-cloud-*`).

```bash
gcloud artifacts repositories describe floodsoftware --location="${REGION}" --project="${PROJECT}"
```

### 2.4 Bucket dei media e Workload Identity del backend

Il backend scrive le immagini su `gs://flood-media` (`MEDIA_STORAGE=gcs`, `GCS_MEDIA_BUCKET=flood-media`, `GCS_AUTH=metadata`) senza file di chiave. Il service account Kubernetes `flood-cloud-backend` (`backend/k8s/serviceaccount.yaml`, annotato con `iam.gke.io/gcp-service-account`) impersona il service account Google `flood-media@flood-software.iam.gserviceaccount.com`, che ha già accesso al bucket. Binding una tantum (fuori dal repository):

```bash
gcloud iam service-accounts add-iam-policy-binding \
  flood-media@flood-software.iam.gserviceaccount.com \
  --project="${PROJECT}" \
  --role=roles/iam.workloadIdentityUser \
  --member="serviceAccount:flood-software.svc.id.goog[flood-v2/flood-cloud-backend]"
```

Gli altri componenti (`stats-service`, `einvoicing-worker`, backoffice) **non** hanno annotazioni né binding: non chiamano API Google.

### 2.5 GitHub Actions → GCP: Workload Identity Federation (nessuna chiave in GitHub)

Le pipeline si autenticano con OIDC. Tutti i workflow usano due **variabili del repository** (Settings → Secrets and variables → Actions → *Variables*; non sono segreti):

| Variabile GitHub | Contenuto |
|---|---|
| `GCP_WIF_PROVIDER` | percorso completo del provider: `projects/<PROJECT_NUMBER>/locations/global/workloadIdentityPools/github/providers/flood-cloud` (pool `github`, provider OIDC `flood-cloud`) |
| `GCP_SERVICE_ACCOUNT` | `gke-github-pipeline-action-flo@flood-software.iam.gserviceaccount.com` (service account esistente, usato dalle pipeline) |

Non servono *secrets* di GitHub: nessun workflow ne usa. Il token OIDC (`id-token: write`) è concesso al solo job `deploy`.

**Environment `production` (job `deploy` del worker delle fatture).** Il job dichiara `environment: production`: va creato in *Settings → Environments* con **revisori obbligatori** e *deployment branches* limitati a `main`, prima di impostare `EINVOICING_WORKER_DEPLOY=true`. Se non esiste, GitHub lo crea al primo run **senza protezioni**. La condizione del provider WIF qui sotto usa `repository`, `ref` ed `event_name`, che restano nel token anche con l'Environment (cambia solo `sub`).

**Da restringere prima del primo deploy** (richiesto da `doc/Technical-Guide.md` §12): la condizione del provider deve ammettere solo il repository, il ref `refs/heads/main` e gli eventi `push` e `workflow_dispatch`, altrimenti un altro branch che modifica il workflow ottiene le credenziali e i segreti:

```bash
gcloud iam workload-identity-pools providers update-oidc flood-cloud \
  --project="${PROJECT}" --location=global --workload-identity-pool=github \
  --attribute-condition="assertion.repository=='DemetraSolutions/flood-cloud' && assertion.ref=='refs/heads/main' && (assertion.event_name=='push' || assertion.event_name=='workflow_dispatch')"
```

Il service account `gke-github-pipeline-action-flo@…` deve poter essere impersonato dal repository (`roles/iam.workloadIdentityUser` sul principal `principalSet://iam.googleapis.com/projects/<PROJECT_NUMBER>/locations/global/workloadIdentityPools/github/attribute.repository/DemetraSolutions/flood-cloud`; verificare che esista, sezione 10).

### 2.6 Ruoli del service account delle pipeline

Cosa serve alle pipeline (operazioni lette dai workflow):

| Operazione nel workflow | Ruolo necessario |
|---|---|
| `docker push` su Artifact Registry | `roles/artifactregistry.writer` sul repository `floodsoftware` |
| `get-gke-credentials` + `kubectl apply` (Secret, ConfigMap, Deployment, Service, ServiceAccount, NetworkPolicy, HTTPRoute, GCPBackendPolicy, HealthCheckPolicy) nel namespace `flood-v2` | oggi `roles/container.admin` / `roles/container.clusterAdmin` (decisione dell'utente del 2026-11-24: si tiene il service account esistente, che ha ruoli su tutto il progetto, anche `storage.admin`) |
| `gcloud secrets versions access latest` | `roles/secretmanager.secretAccessor` **con condizione sul prefisso** del nome del secret (nessun permesso di elenco) |

**Punto di attenzione:** `doc/Technical-Guide.md` §12 documenta la condizione solo per il prefisso `flood-cloud-backend-`. Le pipeline di `stats-service` e `einvoicing-worker` leggono secret con prefissi diversi: la condizione deve coprire **tutti e tre** i prefissi, altrimenti il passo «Sync the Secret from Secret Manager» fallisce con permesso negato. Esempio di binding a livello di progetto:

```bash
gcloud projects add-iam-policy-binding "${PROJECT}" \
  --member="serviceAccount:gke-github-pipeline-action-flo@flood-software.iam.gserviceaccount.com" \
  --role=roles/secretmanager.secretAccessor \
  --condition='title=flood-cloud-secrets,expression=resource.name.startsWith("projects/<PROJECT_NUMBER>/secrets/flood-cloud-backend-") || resource.name.startsWith("projects/<PROJECT_NUMBER>/secrets/flood-cloud-stats-service-") || resource.name.startsWith("projects/<PROJECT_NUMBER>/secrets/flood-cloud-einvoicing-worker-")'
```

(Se esiste già un binding con la sola condizione del backend, va **esteso**, non duplicato: `gcloud projects get-iam-policy` per vedere lo stato attuale.)

Il service account non deve avere `secretmanager.secretAccessor` senza condizione. L'alternativa proposta dalla revisione di sicurezza (service account dedicato con `roles/container.clusterViewer`, RoleBinding limitato a `flood-v2` e `artifactregistry.writer` solo sul repository) non è adottata: è nella sezione 10.

### 2.7 API da abilitare nel progetto

`secretmanager.googleapis.com`, `artifactregistry.googleapis.com`, `container.googleapis.com`, `iamcredentials.googleapis.com`, `sts.googleapis.com` (federazione), oltre a quelle già usate dal cluster e dal Gateway.

### 2.8 DNS e TLS dei due host pubblici

- I record DNS `api-core.floodsoftware.cloud` e `portal.floodsoftware.cloud` puntano all'IP statico globale `flood-ip` del Gateway.
- I certificati sono forniti dal Gateway tramite la mappa di certificati `floodsoftware-cloud-map` (Certificate Manager): la mappa deve contenere una voce che copre **entrambi** gli host (o un wildcard).
- `HTTPRoute` di applicazione (listener `https`) e di redirect `301` HTTP→HTTPS (listener `http`) sono nei manifest di backend e backoffice e le applica la pipeline.
- **Nessun record DNS, nessun certificato, nessuna HTTPRoute per lo `stats-service`.**
- Il bilanciatore ha `GCPBackendPolicy` `flood-cloud-backend` con `timeoutSec: 960` (le estrazioni delle statistiche durano fino a 15 minuti); `STATS_REQUEST_TIMEOUT_MS` deve restare sotto 960 s. Il backoffice resta al timeout predefinito di 30 s.
- `/health/*` **non** è instradato dal Gateway: il bilanciatore sonda i pod direttamente tramite i `HealthCheckPolicy` (`/health/ready` per il backend, `/healthz` per il backoffice).

---

## 3. MongoDB Atlas

### 3.1 Cluster e nodo analytics

- Versione in uso: MongoDB 8.0 (come indicato nei workflow). I database di produzione hanno nomi `<DB_NAME_PREFIX>production_common` e `<DB_NAME_PREFIX>production_<groupId>` (`APP_ENV=production`, prefisso vuoto oggi); la coda di fatturazione del legacy è `<prefisso>production_queue`.
- Il backend usa lo **stesso cluster Atlas del legacy** (decisione D-02): modalità a cluster singolo, `cluster0`, che è anche il cluster del common.
- Le statistiche si leggono dal **nodo analytics** (un nodo dedicato alle letture pesanti, con tag `nodeType:ANALYTICS`): va aggiunto alla configurazione del cluster in Atlas (Cluster → Configuration → *Analytics nodes*). Verificare che esista prima di procedere.

### 3.2 Utenti

Atlas → Database Access. Per ogni utente: autenticazione con password (generata, mai riusata altrove), restrizione al/ai cluster necessari.

| Utente | Per chi | Privilegi | Variabile e secret |
|---|---|---|---|
| **Backend** (lettura/scrittura) | `flood-cloud-backend` | oggi quello condiviso con il legacy (`readWriteAnyDatabase`, D-02). Include `createIndex` (il backend crea gli indici delle statistiche) | `MONGODB_URI` (richiesto), `MONGODB_ANALYTICS_URI` (opzionale) → secret `flood-cloud-backend-…` |
| **Stats** | `flood-cloud-stats-service` | **nessun utente dedicato** (decisione dell'utente del 2026-12-03, aggiorna D-35): usa lo stesso utente e la stessa stringa di `MONGODB_ANALYTICS_URI` del backend, verso il nodo analytics | `MONGODB_STATS_URI` → secret `flood-cloud-stats-service-MONGODB_STATS_URI`, con **lo stesso valore** di `flood-cloud-backend-MONGODB_ANALYTICS_URI` |
| Worker fatture | nessun utente proprio | **stesso utente del backend** (decisione dell'utente del 2026-12-16): nessun utente Atlas da creare; rischio residuo in `doc/Security-Model.md` §10 | `MONGODB_URI` → la pipeline del worker legge il secret del backend `flood-cloud-backend-MONGODB_URI` |

**Rischio residuo accettato (decisione del 2026-12-03, D-35 aggiornata):** lo stats-service non scrive mai (il codice espone solo `find`, `aggregate`, `countDocuments`, `distinct`), ma il database non glielo impedisce più, perché usa l'utente di lettura/scrittura del backend invece di un utente di sola lettura. Se in futuro si vuole la garanzia a livello di database, basta un utente `read` separato e un nuovo valore del secret.

### 3.3 Le due variabili `MONGODB_ANALYTICS_URI` e `MONGODB_STATS_URI` sono diverse

Sono variabili di **componenti diversi** (due secret con prefissi diversi), ma **in produzione hanno lo stesso valore** (decisione dell'utente del 2026-12-03).

| | `MONGODB_ANALYTICS_URI` | `MONGODB_STATS_URI` |
|---|---|---|
| Componente | **backend** | **stats-service** |
| Obbligatoria | no (secret opzionale della pipeline del backend) | **sì** (secret richiesto dalla pipeline dello stats-service) |
| Utente Atlas | quello del backend | **lo stesso** del backend (decisione del 2026-12-03) |
| A cosa serve | letture pesanti del backend (report). Se assente il backend usa `MONGODB_URI` con `readPreference secondaryPreferred` | **tutte** le statistiche e il CRM |
| Dove punta | nodo analytics del cluster (consigliato) | **nodo analytics** del cluster, obbligatoriamente |

Forma della stringa (solo schema, con segnaposto; il valore reale è quello già in uso per `MONGODB_ANALYTICS_URI`):

- schema `mongodb+srv://`, poi le credenziali dell'utente Atlas e l'host del cluster;
- opzioni nella query: `readPreferenceTags=nodeType:ANALYTICS&w=majority`.

**`MONGODB_STATS_URI` = `MONGODB_ANALYTICS_URI` del backend.** La stringa `MONGODB_ANALYTICS_URI` del backend punta già al nodo analytics dedicato con `readPreferenceTags=nodeType:ANALYTICS` (contiene anche `w=majority`, irrilevante per le sole letture). Il secret dello stats-service si crea copiando **lo stesso valore**, senza stamparlo (comando in 4.3). `STATS_READ_PREFERENCE` con il default `secondary` è compatibile con i nodi analytics. Nessun utente Atlas aggiuntivo da creare.

Regole verificate nel codice di configurazione:

- in produzione sono accettate solo `mongodb+srv://` oppure `mongodb://` con `tls=true` nella query (stessa regola per tutte le stringhe del sistema);
- le opzioni del nodo (`readPreferenceTags=nodeType:ANALYTICS`) **stanno nella stringa**; la read preference dello stats-service è la variabile del ConfigMap `STATS_READ_PREFERENCE` (`secondary` predefinito: se il nodo analytics è giù, le statistiche rispondono `503 STATS_UNAVAILABLE` invece di ripiegare sul primario. `secondaryPreferred` ripiegherebbe sul primario: sconsigliato per le letture pesanti);
- la password va codificata per URL se contiene caratteri speciali (`@`, `:`, `/`, `?`, `#`, `%`).

### 3.4 Più cluster (opzionale, solo se si usa `MONGODB_CLUSTERS`)

Vale per backend **e** stats-service con **gli stessi id** nello stesso ordine (`^[a-z][a-z0-9-]{0,31}$`, al massimo 16), p. es. `cluster0,cluster1`:

| Componente | ConfigMap | Secret (al posto del singolo) |
|---|---|---|
| backend | `MONGODB_CLUSTERS`, `MONGODB_COMMON_CLUSTER`, `MONGODB_DEFAULT_GROUP_CLUSTER` | `MONGODB_URI_<ID>` (richiesto, **al posto di** `MONGODB_URI`), `MONGODB_ANALYTICS_URI_<ID>` (opzionale, **al posto di** `MONGODB_ANALYTICS_URI`) |
| stats-service | `MONGODB_CLUSTERS`, `MONGODB_COMMON_CLUSTER`, `MONGODB_DEFAULT_GROUP_CLUSTER` (uguali al backend) | `MONGODB_STATS_URI_<ID>` (**al posto di** `MONGODB_STATS_URI`) |

`<ID>` è l'id in maiuscolo con `-` sostituito da `_` (id `eu-1` → `MONGODB_URI_EU_1`, `MONGODB_STATS_URI_EU_1`). Con `MONGODB_CLUSTERS` impostato le variabili singole devono essere **assenti**. Le liste `REQUIRED_SECRETS`/`OPTIONAL_SECRETS` dei workflow sono **fisse**: in multi-cluster vanno modificate nei workflow (`backend.yml`, `stats-service.yml`, e `einvoicing-worker.yml` se serve) sostituendo `MONGODB_URI` / `MONGODB_STATS_URI` con le varianti `_<ID>`, altrimenti la pipeline cerca il secret sbagliato. Il worker usa sempre una sola `MONGODB_URI` (cluster comune).

### 3.5 Accesso di rete da GKE ad Atlas

- Atlas → Network Access (*IP Access List*): devono essere ammessi gli indirizzi **in uscita** dei pod del cluster `flood-software` (IP esterni dei nodi, oppure l'IP statico di Cloud NAT se i nodi sono privati), oppure va usata una connessione privata (VPC peering o Private Service Connect).
- Gli `stats-service`, backend e worker escono verso Atlas su internet. La NetworkPolicy dello stats-service non limita l'egress; quella del worker (`einvoicing-worker/k8s/networkpolicy.yaml`, decisione dell'utente del 2026-12-16) ammette in uscita solo DNS (53) e TCP 443 e 27017 verso indirizzi **pubblici** (esclusi 10/8, 172.16/12, 192.168/16, 100.64/10 e 169.254/16, cioè rete del cluster, VPC e metadata server). **Se Atlas si raggiunge con VPC peering o Private Service Connect** (indirizzi privati) va aggiunto alla policy del worker un `ipBlock` per quel blocco, altrimenti il worker non si connette.
- Se il legacy gira già sullo stesso cluster GKE e raggiunge lo stesso Atlas, la lista contiene già gli indirizzi giusti: **verificarlo** invece di assumerlo (sezione 10). Le connessioni usano TLS (obbligatorio in produzione).

---

## 4. Segreti in Secret Manager

### 4.1 Come funziona la sincronizzazione (valido per tutti i componenti)

Il job `deploy` crea il Secret Kubernetes dal contenuto di Secret Manager. Il secret `flood-cloud-<componente>-<VARIABILE>` diventa la variabile d'ambiente `<VARIABILE>` del pod. Regole esatte dei workflow:

- le variabili sono un **elenco fisso** (`REQUIRED_SECRETS` / `OPTIONAL_SECRETS` nel workflow): un secret con un nome diverso non viene mai letto;
- si legge sempre l'**ultima versione** (`latest`); un secret `required` assente o illeggibile **ferma il deploy**; un `optional` assente (`NOT_FOUND`) è saltato;
- prima di toccare il cluster il deploy rifiuta un valore **vuoto**, con **byte NUL** o che **termina con un a capo** (`\n` o `\r`). Per questo i valori si creano **senza a capo finale** (`printf '%s'`);
- **valori su più righe (PEM):** sono ammessi gli a capo *interni*; è vietato solo quello **finale**. Un PEM generato da `openssl` termina con un a capo: va tolto (vedi i comandi sotto);
- un valore cambiato in Secret Manager arriva ai pod **solo con un nuovo deploy** (le variabili si leggono all'avvio): l'hash dei valori è nell'annotazione `flood-cloud/secrets-checksum` e fa ripartire i pod;
- **non** creare a mano il Secret Kubernetes: lo gestisce la pipeline.

Creazione di un secret (valore letto da stdin, senza a capo finale):

```bash
# valore generato in locale (esempio: chiave HMAC)
openssl rand -base64 32 | tr -d '\n' | \
  gcloud secrets create flood-cloud-backend-VERSION_HMAC_KEY --project="${PROJECT}" \
    --replication-policy=automatic --data-file=-

# valore già in una variabile di shell, ad esempio incollato da un gestore di password (NON mettere il valore nel comando)
read -rs VALORE && printf '%s' "${VALORE}" | \
  gcloud secrets create flood-cloud-backend-MONGODB_URI --project="${PROJECT}" \
    --replication-policy=automatic --data-file=- ; unset VALORE

# nuova versione di un secret esistente
printf '%s' "${VALORE}" | gcloud secrets versions add flood-cloud-backend-MONGODB_URI --project="${PROJECT}" --data-file=-
```

Verifica (senza stampare il valore): l'ultimo byte non deve essere un a capo.

```bash
gcloud secrets versions access latest --secret=flood-cloud-backend-MONGODB_URI --project="${PROJECT}" \
  | tail -c1 | od -An -c      # NON deve mostrare \n
```

### 4.2 Backend (`flood-cloud-backend-<VARIABILE>`)

Elenco in `backend.yml`: `REQUIRED_SECRETS: MONGODB_URI LEGACY_PASSWORD_PEPPER VERSION_HMAC_KEY`; `OPTIONAL_SECRETS: MONGODB_ANALYTICS_URI CERVED_API_KEY GOOGLE_MAPS_API_KEY SATISPAY_PUBLIC_KEY STATS_TOKEN_PRIVATE_KEY`.

| Secret (nome esatto) | Obbligatorio | Cos'è | Come crearlo | Chi lo usa |
|---|---|---|---|---|
| `flood-cloud-backend-MONGODB_URI` | **sì** | stringa di connessione Atlas dell'utente lettura/scrittura (`mongodb+srv://`) | dalla console Atlas, con l'utente del backend (3.2) | backend: tutte le letture/scritture |
| `flood-cloud-backend-LEGACY_PASSWORD_PEPPER` | **sì** | pepper degli hash password del legacy (non vuoto, senza spazi iniziali/finali) | **non si inventa**: deve essere quello con cui il legacy ha calcolato gli hash esistenti (da chiedere, sezione 10) | backend: verifica/aggiornamento password |
| `flood-cloud-backend-VERSION_HMAC_KEY` | **sì** | chiave HMAC-SHA256 per le versioni (ETag) di aziende e punti vendita; base64/base64url di almeno 32 byte | `openssl rand -base64 32` | backend |
| `flood-cloud-backend-MONGODB_ANALYTICS_URI` | no | connessione al nodo analytics per le letture pesanti **del backend** (non è quella dello stats-service) | stringa dell'utente del backend con `readPreferenceTags=nodeType:ANALYTICS` | backend |
| `flood-cloud-backend-CERVED_API_KEY` | no | chiave API Cerved (almeno 16 caratteri stampabili, senza spazi); senza, la ricerca per partita IVA risponde 503. **Mai riusare quella del legacy** (compromessa) | richiederne una nuova a Cerved | backend |
| `flood-cloud-backend-GOOGLE_MAPS_API_KEY` | no | chiave Geocoding; senza, il geocoding risponde 503. Va ristretta in console alla sola Geocoding API e all'IP di uscita | console Google Maps Platform | backend |
| `flood-cloud-backend-SATISPAY_PUBLIC_KEY` | no | chiave **pubblica** RSA di piattaforma (PEM, almeno 2048 bit) per Satispay; attiva Satispay solo insieme a `SATISPAY_AUTH_BASE_URL` (già nel ConfigMap) | PEM su più righe, senza a capo finale (vedi sotto) | backend |
| `flood-cloud-backend-STATS_TOKEN_PRIVATE_KEY` | no (ma **necessario per accendere le statistiche**) | chiave **privata** Ed25519 (PEM PKCS#8) che firma il token interno verso lo stats-service | sezione 5 | backend (firma) |

PEM su più righe (vale per `SATISPAY_PUBLIC_KEY`, `STATS_TOKEN_PRIVATE_KEY`, `CREDENTIALS_PRIVATE_KEY`): la pipeline si aspetta il PEM **con i propri a capo interni e senza a capo finale**. Il modo più semplice, perché la sostituzione di comando toglie gli a capo finali:

```bash
printf '%s' "$(cat percorso/chiave.pem)" | gcloud secrets create flood-cloud-backend-<VARIABILE> \
  --project="${PROJECT}" --replication-policy=automatic --data-file=-
```

(Il PEM non deve restare su disco: cancellare i file dopo il caricamento, sezione 5.)

Variabili segrete **non** previste dal backend in Secret Manager: nessuna chiave dei provider dei punti vendita (Dojo, TS Hospitality, ecc.) sta qui, le credenziali dei singoli punti vendita sono nei punti vendita stessi.

### 4.3 Stats-service (`flood-cloud-stats-service-<VARIABILE>`)

Elenco in `stats-service.yml`: `REQUIRED_SECRETS: MONGODB_STATS_URI`; `OPTIONAL_SECRETS` vuoto.

| Secret (nome esatto) | Obbligatorio | Cos'è | Come crearlo | Chi lo usa |
|---|---|---|---|---|
| `flood-cloud-stats-service-MONGODB_STATS_URI` | **sì** | connessione al **nodo analytics** (3.3), **stesso valore** di `flood-cloud-backend-MONGODB_ANALYTICS_URI` | copia dal secret del backend (comando sotto) | stats-service |

Creazione copiando il valore dal secret del backend, **senza stamparlo** (il secret del backend è già senza a capo finale, quindi la copia lo resta; la pipeline rifiuta altrimenti):

```bash
gcloud secrets create flood-cloud-stats-service-MONGODB_STATS_URI --project="${PROJECT}" --replication-policy=automatic
gcloud secrets versions access latest --secret=flood-cloud-backend-MONGODB_ANALYTICS_URI --project="${PROJECT}" \
  | gcloud secrets versions add flood-cloud-stats-service-MONGODB_STATS_URI --project="${PROJECT}" --data-file=-
# verifica senza stampare: l'ultimo byte non deve essere un a capo
gcloud secrets versions access latest --secret=flood-cloud-stats-service-MONGODB_STATS_URI --project="${PROJECT}" | tail -c1 | od -An -c
```

Richiede che `flood-cloud-backend-MONGODB_ANALYTICS_URI` esista (è un secret opzionale del backend). La copia è un valore a sé: se il secret del backend cambia (rotazione), va aggiornato anche questo (9.3). **Rischio residuo accettato** (decisione del 2026-12-03, D-35 aggiornata): il servizio non scrive mai, ma il database non lo impedisce più, perché usa l'utente del backend.

La chiave pubblica del token **non** è un secret: sta nel ConfigMap (sezione 6). In multi-cluster: `flood-cloud-stats-service-MONGODB_STATS_URI_<ID>` al posto del precedente (e `REQUIRED_SECRETS` va adeguato).

### 4.4 Backoffice

Nessun segreto. Il Deployment referenzia un `flood-cloud-backoffice-secrets` marcato `optional: true`, che non esiste e non serve. La pipeline non legge Secret Manager.

### 4.5 E-invoicing worker (`flood-cloud-einvoicing-worker-<VARIABILE>`)

Elenco in `einvoicing-worker.yml`: `REQUIRED_SECRETS: MONGODB_URI`; `OPTIONAL_SECRETS: CREDENTIALS_PRIVATE_KEY`.

| Secret (nome esatto) | Obbligatorio | Cos'è | Come crearlo | Chi lo usa |
|---|---|---|---|---|
| `flood-cloud-einvoicing-worker-CREDENTIALS_PRIVATE_KEY` | no | chiave privata X25519 (PEM PKCS#8, creata con `printf '%s'`) che decifra le credenziali Aruba; si crea **solo al passaggio** del worker in `send`, in fase ombra non deve esistere; per tornare in ombra si **elimina** il segreto (disabilitare la versione blocca il deploy). La connessione MongoDB del worker è `flood-cloud-backend-MONGODB_URI` (3.2) | generata dall'ops | worker |
| `flood-cloud-einvoicing-worker-CREDENTIALS_PRIVATE_KEY` | no; **richiesto solo con `WORKER_HUBS` non vuoto** (modalità `send`) | chiave **privata** X25519 (PEM PKCS#8) che decifra le credenziali dei provider cifrate dal backend con `CREDENTIALS_PUBLIC_KEY` | `openssl genpkey -algorithm X25519 -out private.pem`, poi PEM senza a capo finale come in 4.2; la pubblica va nel ConfigMap del **backend** (`CREDENTIALS_PUBLIC_KEY` e `CREDENTIALS_PUBLIC_KEY_ID`) | worker |

Il worker parte in `WORKER_MODE=shadow`: non invia nulla né legge credenziali. Il passaggio a `send` segue il runbook di `doc/Technical-Guide.md` §13 e **non fa parte di questo rilascio**.

---

## 5. Chiavi del token interno Ed25519 (backend → stats-service)

Il backend firma ogni chiamata allo stats-service con la **chiave privata**; lo stats-service la verifica con la **chiave pubblica** (non può emettere token). Le due metà hanno lo **stesso `KEY_ID`** (`^[a-z0-9-]{1,32}$`, p. es. `stats-1`). **Una coppia per ambiente, mai riusata altrove.**

| Metà | Dove | Variabile | Natura |
|---|---|---|---|
| privata (PEM PKCS#8) | Secret Manager `flood-cloud-backend-STATS_TOKEN_PRIVATE_KEY` | `STATS_TOKEN_PRIVATE_KEY` (backend) | **segreto** |
| pubblica (PEM SPKI) | ConfigMap `stats-service/k8s/configmap.yaml` | `STATS_TOKEN_PUBLIC_KEY` (stats-service) | non segreta |
| id | ConfigMap del backend **e** ConfigMap dello stats-service | `STATS_TOKEN_KEY_ID` (entrambi) | non segreto |

### 5.1 Generazione e caricamento

Su una macchina fidata, in una cartella temporanea:

```bash
umask 077
WORK="$(mktemp -d)" && cd "${WORK}"
openssl genpkey -algorithm ED25519 -out stats-private.pem
openssl pkey -in stats-private.pem -pubout -out stats-public.pem

# 1) Privata -> Secret Manager (senza a capo finale)
printf '%s' "$(cat stats-private.pem)" | gcloud secrets create flood-cloud-backend-STATS_TOKEN_PRIVATE_KEY \
  --project="${PROJECT}" --replication-policy=automatic --data-file=-

# 2) Pubblica su UNA riga con \n, da incollare tra doppi apici in STATS_TOKEN_PUBLIC_KEY del ConfigMap dello stats-service
awk '{printf "%s\\n", $0}' stats-public.pem | sed 's/\\n$//' ; echo

# 3) Pulizia: la privata non deve restare su disco
cd - >/dev/null && shred -u "${WORK}/stats-private.pem" 2>/dev/null || rm -P "${WORK}/stats-private.pem" 2>/dev/null || rm -f "${WORK}/stats-private.pem"
rm -rf "${WORK}"
```

Nel repository (modifiche da fare, commit su `main`; la chiave pubblica è pubblica per costruzione):

- `stats-service/k8s/configmap.yaml`: `STATS_TOKEN_PUBLIC_KEY: "<PEM pubblico su una riga con \n>"` e `STATS_TOKEN_KEY_ID: "stats-1"`. **Lo stats-service rifiuta di avviarsi con questi due campi vuoti.**
- `backend/k8s/configmap.yaml`: stesso `STATS_TOKEN_KEY_ID: "stats-1"` (la riga è commentata finché la chiave non esiste, sezione 6).

Il backend valida la privata all'avvio (deve essere PKCS#8 Ed25519, mai una pubblica o un altro tipo) e rifiuta di partire se `STATS_SERVICE_URL` è impostato senza chiave e id, o se uno dei due compare senza l'altro.

### 5.2 Rotazione senza interruzione

Procedura di `doc/Security-Model.md` §11-bis.2 applicata ai file reali. Sostituisci `stats-2` con il nuovo id (**deve essere diverso** dal vecchio).

1. **Genera** la nuova coppia come in 5.1, ma non toccare ancora il secret esistente.
2. **Stats-service accetta la nuova pubblica insieme alla vecchia.** In `stats-service/k8s/configmap.yaml` imposta `STATS_TOKEN_PUBLIC_KEY_NEXT` (PEM su una riga) e `STATS_TOKEN_KEY_ID_NEXT: "stats-2"` (**entrambe o nessuna**), commit su `main` → la pipeline `stats-service` rilascia (il checksum del ConfigMap riavvia i pod).
3. **Backend firma con la nuova privata.**
   ```bash
   printf '%s' "$(cat stats-private-nuova.pem)" | gcloud secrets versions add flood-cloud-backend-STATS_TOKEN_PRIVATE_KEY --project="${PROJECT}" --data-file=-
   ```
   In `backend/k8s/configmap.yaml` imposta `STATS_TOKEN_KEY_ID: "stats-2"`; commit su `main` → la pipeline `backend` rilascia e legge la nuova versione. (Se non si modifica il ConfigMap ma solo il secret: `gh workflow run backend.yml --ref main`.)
4. **Attendi almeno 2 minuti** (i token in volo durano al più ~35 s), poi **promuovi** la nuova pubblica: in `stats-service/k8s/configmap.yaml` sposta la nuova pubblica e `stats-2` in `STATS_TOKEN_PUBLIC_KEY` / `STATS_TOKEN_KEY_ID`, svuota le due `_NEXT`; commit → rilascio dello stats-service.
5. **Disabilita la vecchia versione** del secret dopo aver verificato che le statistiche rispondono:
   ```bash
   gcloud secrets versions list flood-cloud-backend-STATS_TOKEN_PRIVATE_KEY --project="${PROJECT}"
   gcloud secrets versions disable <NUMERO_VERSIONE_VECCHIA> --secret=flood-cloud-backend-STATS_TOKEN_PRIVATE_KEY --project="${PROJECT}"
   ```
6. **Compromissione** della privata: saltare l'attesa del punto 4. Lo stats-service smette subito di accettare il vecchio `kid` appena la vecchia pubblica esce dalla sua configurazione.
7. Cancellare dalla macchina i file PEM usati.

---

## 6. ConfigMap per componente (valori di produzione)

I ConfigMap sono nel repository e li applica la pipeline: **si modificano i file in `*/k8s/configmap.yaml` e si fa commit su `main`**, mai con `kubectl edit`. Le variabili opzionali non elencate usano i default (elenco completo in `*/.env.example`).

### 6.1 Backend (`backend/k8s/configmap.yaml`, ConfigMap `flood-cloud-backend-config`)

| Variabile | Valore di produzione | Note |
|---|---|---|
| `APP_ENV` | `production` | **richiesta**; entra nel nome dei database; **uguale** a quella dello stats-service e del worker |
| `PORT` | `3000` | deve coincidere con `containerPort` |
| `DB_NAME_PREFIX` | `""` | **uguale** su backend, stats-service, worker |
| `TRUST_PROXY` | `2` | il bilanciatore globale aggiunge `client, lb-ip` a `X-Forwarded-For` |
| `API_PUBLIC_BASE_URL` | `https://api-core.floodsoftware.cloud` | **richiesta**; deve essere **uguale** a `API_BASE_URL` del backoffice (base del claim `htu` delle prove DPoP) |
| `CORS_ALLOWED_ORIGINS` | `https://portal.floodsoftware.cloud` | origin esatte, solo `https` in produzione; **deve contenere** l'origin del backoffice |
| `BACKOFFICE_PUBLIC_URL` | `https://portal.floodsoftware.cloud` | **accende il server OAuth 2.1 dell'MCP**; stessa origin del backoffice, **deve essere anche in `CORS_ALLOWED_ORIGINS`**; vuota: `/oauth` e i documenti `.well-known` rispondono 404 e `/mcp` accetta i soli token personali. La pagina di consenso è `<BACKOFFICE_PUBLIC_URL>/oauth/consent` |
| `MCP_ALLOWED_ORIGINS` | `""` | origin ammesse nell'header `Origin` di `/mcp`; vuoto = ogni richiesta con `Origin` è rifiutata (403) e quelle senza passano: giusto per i client AI che non sono browser. Nessun header CORS è mai inviato su `/mcp` |
| `MCP_OAUTH_REDIRECT_URIS` | `""` | vuoto = predefiniti `https://claude.ai/api/mcp/auth_callback` e `https://claude.com/api/mcp/auth_callback`; se valorizzato, **sostituisce** i predefiniti (elenco di URI `https` esatti, confronto come stringhe intere) |
| `MCP_OAUTH_LOOPBACK` | `on` | URI di ritorno loopback (`http://127.0.0.1`, `http://[::1]`, `http://localhost`, porta qualsiasi) per Claude Desktop e Claude Code; `off` lascia solo claude.ai |
| `MCP_OAUTH_LOOPBACK_PATHS` | `""` | vuoto = `/callback` |
| `MEDIA_STORAGE` / `GCS_MEDIA_BUCKET` / `GCS_AUTH` | `gcs` / `flood-media` / `metadata` | Workload Identity (2.4) |
| `GROUP_FILES_HOST` | `https://storage.googleapis.com/flood-media` | host dei file dei gruppi |
| `LEGACY_PASSWORD_COEXISTENCE` | `true` | spegnere al cutover finale |
| `SATISPAY_AUTH_BASE_URL`, `DOJO_BASE_URL`, `GEOCODING_BASE_URL` | già valorizzati | provider spenti se manca la loro chiave |
| `DOJO_RESELLER_ID`, `DOJO_SOFTWARE_HOUSE_ID`, `TSH_AUTH_BASE_URL`, `TSH_API_BASE_URL` (e `TSH_TEST_*`) | **commentati nel file** | «TO BE SET»: i valori non sono nel repository (sezione 10) |
| `CREDENTIALS_PUBLIC_KEY`, `CREDENTIALS_PUBLIC_KEY_ID` | vuote | pubblica X25519 del worker fatture (4.5); senza, il salvataggio di un account Aruba risponde 503 |
| **`STATS_SERVICE_URL`** | `http://flood-cloud-stats-service.flood-v2.svc.cluster.local` | **commentata** nel file finché le chiavi non esistono. È il DNS interno del Service (`stats-service/k8s/service.yaml`, porta 80); solo origine, nessun percorso |
| **`STATS_TOKEN_KEY_ID`** | `stats-1` (o l'id scelto) | **commentata** finché le chiavi non esistono; uguale a quella dello stats-service |
| `STATS_REQUEST_TIMEOUT_MS` | vuoto (960000) | resta sotto il timeout del bilanciatore (960 s) |
| `RATE_LIMIT_STATS_PER_USER`, `RATE_LIMIT_STATS_EXPORT_PER_USER`, `STATS_UM_TTL_MINUTES` | vuote | default 30 al minuto, 6 al minuto, 240 minuti |

**Le statistiche sono accese solo con tutti e tre**: `STATS_SERVICE_URL`, `STATS_TOKEN_KEY_ID` e il secret `STATS_TOKEN_PRIVATE_KEY`. Senza `STATS_SERVICE_URL` le route delle statistiche rispondono `503 STATS_UNAVAILABLE` e il deploy non ne dipende. **Se si imposta `STATS_SERVICE_URL` ma il secret della chiave manca** (è opzionale per la pipeline: viene saltato se `NOT_FOUND`), il backend rifiuta di avviarsi per errore di configurazione; con `maxUnavailable: 0` il vecchio pod resta in servizio ma il rollout fallisce dopo 5 minuti.

### 6.2 Stats-service (`stats-service/k8s/configmap.yaml`, ConfigMap `flood-cloud-stats-service-config`)

| Variabile | Valore di produzione | Note |
|---|---|---|
| `APP_ENV` | `production` | **deve** essere uguale a quella del backend, altrimenti il servizio legge altri database |
| `DB_NAME_PREFIX` | `""` | uguale al backend |
| `STATS_TOKEN_PUBLIC_KEY` | PEM SPKI Ed25519 (una riga con `\n`) | **richiesta, vuota nel repository**: il servizio non parte finché non è valorizzata (5.1) |
| `STATS_TOKEN_KEY_ID` | `stats-1` | **richiesta**, uguale a quella del backend |
| `STATS_TOKEN_PUBLIC_KEY_NEXT`, `STATS_TOKEN_KEY_ID_NEXT` | vuote | solo durante la rotazione (entrambe o nessuna, id diverso) |
| `STATS_READ_PREFERENCE` | `secondary` | `secondary` o `secondaryPreferred` |
| `PORT` | `8080` | deve coincidere con `containerPort` e con la porta della NetworkPolicy |
| `MONGODB_CLUSTERS`, `MONGODB_COMMON_CLUSTER`, `MONGODB_DEFAULT_GROUP_CLUSTER` | vuote | uguali al backend in multi-cluster (3.4) |
| `MAX_CONCURRENT_REQUESTS`, `QUERY_MAX_TIME_MS`, `REQUEST_TIMEOUT_MS`, `REQUEST_BODY_LIMIT_BYTES`, `LOG_LEVEL`, `MONGODB_MAX_POOL_SIZE`, `MONGODB_SERVER_SELECTION_TIMEOUT_MS` | vuote | default: 8 richieste, 60000 ms per lettura, 900000 ms per richiesta, 65536 byte, `info`, pool 20, 5000 ms |

`REQUEST_TIMEOUT_MS` (900000) più un margine è ciò che il backend e il Gateway aspettano (960 s): se lo si alza, alzare in coerenza `STATS_REQUEST_TIMEOUT_MS` e `timeoutSec` di `backend/k8s/backendpolicy.yaml`. `ALLOW_ENV_FILE_IN_PRODUCTION` non va mai impostata su un server.

### 6.3 Backoffice (`backoffice/k8s/configmap.yaml`, ConfigMap `flood-cloud-backoffice-config`)

| Variabile | Valore | Note |
|---|---|---|
| `PORT` | `8080` | uguale a `containerPort` |
| `API_BASE_URL` | `https://api-core.floodsoftware.cloud` | senza `/v1`; **uguale** a `API_PUBLIC_BASE_URL` del backend; è servita alla SPA da `/config.json` e ammessa nel `connect-src` della CSP. Nessun segreto nella build |

### 6.4 E-invoicing worker (`einvoicing-worker/k8s/configmap.yaml`, ConfigMap `flood-cloud-einvoicing-worker-config`)

| Variabile | Valore | Note |
|---|---|---|
| `APP_ENV` | `production` | uguale al backend |
| `DB_NAME_PREFIX` | `""` | uguale al backend |
| `HEALTH_PORT` | `8080` | uguale a `containerPort` |
| `WORKER_MODE` | `shadow` | **non cambiare in questo rilascio**; `send` solo col runbook di `doc/Technical-Guide.md` §13 |
| `WORKER_HUBS`, `SHADOW_HUBS`, `CREDENTIALS_PRIVATE_KEY_ID`, `ARUBA_ENVIRONMENT` | vuote | `WORKER_HUBS` vuoto = il worker non tratta nulla |

`WORKER_INSTANCE_ID` e `BUILD_SHA` li imposta il Deployment, non il ConfigMap.

---

## 7. Ordine del rilascio

Prerequisito: le sezioni 2 e 3.1 sono già a posto (cluster, namespace, Gateway, DNS/TLS, WIF, Atlas con nodo analytics).

Prima di iniziare ricorda come partono le pipeline: **un push (o merge) su `main` che tocca un componente fa partire la sua pipeline**, e se la stessa modifica tocca più componenti partono in parallelo. Il deploy di un componente dipende dai suoi segreti e, per lo stats-service, dal suo ConfigMap: **prepara tutto prima** del merge su `main`.

Sul fatto che la pipeline dello stats-service si ferma ai segreti finché non esistono (verificato in `.github/workflows/stats-service.yml`): nel job `deploy` l'ordine è login GCP → build → **push dell'immagine** → credenziali GKE → «Sync the Secret from Secret Manager» → manifest → rollout. Se `flood-cloud-stats-service-MONGODB_STATS_URI` non esiste (o non è leggibile) il passo dei segreti esce con errore **prima di qualunque `kubectl`**: il cluster non viene toccato (nessun Secret, ConfigMap o Deployment creato o modificato), ma l'immagine è già stata caricata in Artifact Registry. Per ripartire dopo aver creato i segreti: *Re-run failed jobs* della run, oppure `gh workflow run stats-service.yml --ref main`.

### Checklist

1. **GitHub e GCP (una tantum).** Variabili del repository `GCP_WIF_PROVIDER` e `GCP_SERVICE_ACCOUNT` (2.5); condizione del provider WIF ristretta a `main` (2.5); ruoli del service account, compresa la condizione `secretAccessor` sui **tre** prefissi (2.6); NetworkPolicy applicate dal cluster (2.2).
2. **Atlas.** Nessun nuovo utente: verifica che `flood-cloud-backend-MONGODB_ANALYTICS_URI` esista (la stringa del nodo analytics con l'utente del backend, che può creare indici) e che l'utente del worker (3.2) sia pronto se si rilascia il worker.
3. **Secret Manager: segreti dei componenti.**
   - `flood-cloud-stats-service-MONGODB_STATS_URI`: copia di `flood-cloud-backend-MONGODB_ANALYTICS_URI` (comando in 4.3, senza stampare il valore);
   - backend: `MONGODB_URI`, `LEGACY_PASSWORD_PEPPER`, `VERSION_HMAC_KEY` (se non già presenti) e gli opzionali che servono (4.2);
   - worker: nessun segreto per la connessione (usa `flood-cloud-backend-MONGODB_URI`); `flood-cloud-einvoicing-worker-CREDENTIALS_PRIVATE_KEY` solo al passaggio in `send` (4.5).
4. **Chiavi del token interno** (5.1): genera la coppia; carica la privata come `flood-cloud-backend-STATS_TOKEN_PRIVATE_KEY`; **metti pubblica e `STATS_TOKEN_KEY_ID` in `stats-service/k8s/configmap.yaml`**, commit.
5. **Deploy dello stats-service.** Merge/push su `main` con le modifiche di `stats-service/` (ConfigMap con la chiave pubblica incluso). Attendi la pipeline `stats-service` fino a `rollout status` riuscito (2 repliche pronte). Se il ConfigMap ha ancora la chiave vuota i pod non partono e il rollout va in timeout dopo 5 minuti.
6. **Verifica la NetworkPolicy e la raggiungibilità interna** dello stats-service (sezione 8.2) **prima** di accenderlo dal backend.
7. **Indici delle statistiche, delle vendite e del magazzino** sui gruppi esistenti, **fuori orario** (su gruppi con milioni di vendite o di movimenti la costruzione pesa sul primario; il backend li crea comunque da solo, in background, alla prima richiesta di un gruppo e all'onboarding):
   ```bash
   kubectl -n "${NS}" exec deploy/flood-cloud-backend -c api -- \
     node src/tools/ensure-stats-indexes/cli.ts --env production
   ```
   Oltre agli indici delle statistiche il comando crea l'indice dell'elenco delle vendite (`sales` `{ date: -1, _id: -1 }`), quello degli acquisti di un cliente e gli indici dei movimenti di magazzino (compresi i parziali su `saleId` e `documentId`), ed elimina gli indici del magazzino sostituiti, come fa il backend a runtime; la riga di riepilogo resta `Statistics indexes …`. Il comando è idempotente, lavora un gruppo alla volta e stampa solo conteggi: `Statistics indexes (production): N groups, … failed`. Exit code `0` = tutto fatto; `2` = qualche gruppo fallito o su un cluster non configurato; `1` = errore (anche `APP_ENV` diverso da `--env`). Opzione: `--group <24 caratteri esadecimali>` per un solo gruppo. **`--env production` è obbligatorio**: il predefinito è `development` e il comando rifiuta di partire se non coincide con `APP_ENV`. Per esecuzioni lunghe usare un pod usa-e-getta (vedi dopo).
8. **Migrazione dei permessi CRM** (`migrate:crm`): prima **a secco** (è il predefinito, non scrive nulla), poi con `--apply`.
   ```bash
   # prova a secco: stampa solo conteggi
   kubectl -n "${NS}" exec deploy/flood-cloud-backend -c api -- \
     node src/tools/migrate-crm-permission/cli.ts --env production
   # applicazione (idempotente; scrive solo su `users` del cluster comune)
   kubectl -n "${NS}" exec deploy/flood-cloud-backend -c api -- \
     node src/tools/migrate-crm-permission/cli.ts --env production --apply
   ```
   Dà il modulo `crm` ai soli utenti `SA` con `stats.r` che non ce l'hanno (`crm.r` e `crm.w`) e `crm.w` a quelli con `crm.r` e senza chiave `crm.w`. Exit `1` se la scrittura fallisce. È il passo di rilascio esplicito del CRM: il server non concede mai il modulo da solo. Va eseguito **prima di accendere le statistiche per gli utenti**, o subito dopo il passo 9, ma comunque prima di comunicare l'apertura del CRM.
9. **Anagrafiche dei dealer** (`migrate:dealers`): da `doc/Tasks.md` risultano già create in produzione dall'utente. Se non si è certi, prova a secco (non scrive): `node src/tools/migrate-dealers/cli.ts --env production`; `--apply` solo se il conteggio lo richiede. Gli altri tool in `backend/src/tools/` (`sync:copies`, `profile:legacy`, `purge:trashed-groups`) **non** sono passi di rilascio.
10. **Accendi le statistiche nel backend.** In `backend/k8s/configmap.yaml` decommenta `STATS_SERVICE_URL: "http://flood-cloud-stats-service.flood-v2.svc.cluster.local"` e `STATS_TOKEN_KEY_ID: "<lo stesso id del passo 4>"`; commit su `main` → la pipeline `backend` rilegge il secret `STATS_TOKEN_PRIVATE_KEY` (ora presente) e rilascia. Controlla anche `BACKOFFICE_PUBLIC_URL`, `CORS_ALLOWED_ORIGINS`, `API_PUBLIC_BASE_URL` (6.1).
11. **Backoffice.** Rilascia la pipeline `backoffice` (push su `main` con modifiche in `backoffice/`) dopo il backend: `API_BASE_URL` deve già coincidere con `API_PUBLIC_BASE_URL`. Se il backoffice è già in produzione, il passo può non servire: la UI delle statistiche è nell'immagine in uso.
12. **E-invoicing worker, se applicabile.** Con il secret `MONGODB_URI` creato e l'utente Atlas del worker pronto: push su `main` con modifiche in `einvoicing-worker/`. Resta in `WORKER_MODE=shadow`.
13. **Impostazioni applicative (non cloud).** L'interruttore di sicurezza **«Accesso MCP»** (campo `mcpTokens` della politica di sicurezza, impostazione del PSA) è spento di default: finché è spento nessuno può collegare un'app all'MCP, anche con OAuth acceso. Il PSA lo accende dal backoffice quando si decide di aprire l'MCP.
14. **Verifiche** della sezione 8.

Pod usa-e-getta per i tool (utile per `ensure-stats-indexes` lunghi, o se non c'è un pod del backend in esecuzione); usa la stessa immagine, lo stesso ConfigMap e lo stesso Secret del backend:

```bash
IMAGE="$(kubectl -n "${NS}" get deploy flood-cloud-backend -o jsonpath='{.spec.template.spec.containers[0].image}')"
kubectl -n "${NS}" run backend-tool --rm -i --restart=Never --image="${IMAGE}" \
  --overrides='{"spec":{"containers":[{"name":"backend-tool","image":"'"${IMAGE}"'","command":["node","src/tools/ensure-stats-indexes/cli.ts","--env","production"],"envFrom":[{"configMapRef":{"name":"flood-cloud-backend-config"}},{"secretRef":{"name":"flood-cloud-backend-secrets"}}]}]}}'
```

Nota: l'immagine di runtime non contiene `npm`: i tool si lanciano con `node src/tools/<nome>/cli.ts`, non con `npm run`. Chi esegue questi comandi ha bisogno del permesso `pods/exec` (o `pods/create`) nel namespace `flood-v2`, che il service account delle pipeline non ha per questo scopo.

---

## 8. Verifiche dopo il rilascio

### 8.1 Rollout e sonde

```bash
for d in flood-cloud-backend flood-cloud-backoffice flood-cloud-stats-service flood-cloud-einvoicing-worker; do
  kubectl -n "${NS}" rollout status "deployment/${d}" --timeout=5m
done
kubectl -n "${NS}" get pods -o wide
kubectl -n "${NS}" get deploy,svc,networkpolicy,httproute,gcpbackendpolicy,healthcheckpolicy
```

Attese: backend 1/1, backoffice 1/1, stats-service 2/2, worker 1/1 (nessun Service per il worker).

| Componente | Liveness | Readiness | Note |
|---|---|---|---|
| backend | `GET /health/live` (porta 3000) | `GET /health/ready` (pinga MongoDB) | **non** instradati dal Gateway (404 da fuori) |
| stats-service | `GET /health/live` (8080) | `GET /health/ready` | solo interno |
| backoffice | `GET /healthz` (8080) | `GET /healthz` | |
| worker | `GET /health/live` (8080) | nessuna | fallisce se il ciclo non batte per `HEALTH_STALE_MS` |

Le sonde si controllano da una porta inoltrata (le immagini non hanno `curl`):

```bash
kubectl -n "${NS}" port-forward deploy/flood-cloud-backend 3000:3000 &
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/health/ready ; kill %1
```

### 8.2 NetworkPolicy dello stats-service

Il backend deve raggiungere il servizio; un pod **senza** l'etichetta del backend no. Si usa solo l'immagine del backend (c'è `node`):

```bash
URL=http://flood-cloud-stats-service.flood-v2.svc.cluster.local/health/live
PROBE="fetch('${URL}',{signal:AbortSignal.timeout(5000)}).then(r=>console.log('HTTP',r.status)).catch(e=>console.log('NON RAGGIUNGIBILE',e.name))"

# 1) dal backend: deve stampare "HTTP 200"
kubectl -n "${NS}" exec deploy/flood-cloud-backend -c api -- node -e "${PROBE}"

# 2) da un pod qualsiasi che NON è il backend: deve stampare "NON RAGGIUNGIBILE" (timeout)
IMAGE="$(kubectl -n "${NS}" get deploy flood-cloud-backend -o jsonpath='{.spec.template.spec.containers[0].image}')"
kubectl -n "${NS}" run nettest --rm -i --restart=Never --image="${IMAGE}" --command -- node -e "${PROBE}"
```

Se il secondo comando risponde `HTTP 200`, **le NetworkPolicy non sono applicate**: tornare a 2.2 e non lasciare lo stats-service in questo stato. Se le sonde del kubelet dello stats-service falliscono con la policy applicata (Dataplane V2), controllare prima il logging delle connessioni e solo dopo aggiungere un `ipBlock` per il range dei nodi (indicazione nel commento di `stats-service/k8s/networkpolicy.yaml`).

### 8.3 Statistiche end to end

- **Backoffice**: aprire `https://portal.floodsoftware.cloud`, entrare con un utente con permesso `stats.r` (SA, PSA, ecc.) su un gruppo e aprire la sezione **Statistiche** (Dashboard/Vendite): la pagina deve mostrare dati, non un errore. Prova anche un export (CSV).
- **Servizio spento (comportamento documentato)**: con `STATS_SERVICE_URL` non impostata, o con il servizio irraggiungibile in modo che il cluster di dati non sia disponibile, il backend risponde **`503 STATS_UNAVAILABLE`** e la pagina mostra l'errore corrispondente; il resto del backoffice non è toccato. `502 PROVIDER_ERROR` indica invece token rifiutato (chiavi o `KEY_ID` non allineati) o risposta non valida del servizio; `504 STATS_TIMEOUT` indica estrazione oltre il tempo massimo.
- **MCP / OAuth** (dopo il passo 10): dall'esterno, i documenti di scoperta sono pubblici.
  ```bash
  curl -s -o /dev/null -w '%{http_code}\n' https://api-core.floodsoftware.cloud/.well-known/oauth-protected-resource      # 200 con BACKOFFICE_PUBLIC_URL impostata
  curl -s -o /dev/null -w '%{http_code}\n' https://api-core.floodsoftware.cloud/.well-known/oauth-authorization-server    # 200
  curl -s -o /dev/null -w '%{http_code}\n' https://api-core.floodsoftware.cloud/health/ready                              # 404 (non instradato)
  ```
  Con `BACKOFFICE_PUBLIC_URL` vuota i primi due rispondono 404.
- Host: `http://portal.floodsoftware.cloud` e `http://api-core.floodsoftware.cloud` devono rispondere `301` verso `https`.

### 8.4 Log da guardare

```bash
kubectl -n "${NS}" logs deploy/flood-cloud-stats-service --tail=100          # un solo pod; per tutti: -l app.kubernetes.io/name=flood-cloud-stats-service --prefix
kubectl -n "${NS}" logs deploy/flood-cloud-backend --tail=100
kubectl -n "${NS}" logs deploy/flood-cloud-einvoicing-worker --tail=100
```

Cosa cercare:

- stats-service: errori di configurazione all'avvio (nome della variabile e motivo, mai i valori), rifiuti del token con il motivo (`kid` sconosciuto, firma, scadenza), `CLUSTER_UNAVAILABLE` (nodo analytics non raggiungibile, IP access list, credenziali);
- backend: errore di configurazione `STATS_*` all'avvio, `502`/`503` sulle chiamate verso lo stats-service, errori di connessione ad Atlas;
- pipeline: nella run, il passo «Sync the Secret from Secret Manager» stampa «Secret keys: …» con i soli **nomi** dei secret letti (verifica che ci sia `STATS_TOKEN_PRIVATE_KEY` nel backend).

---

## 9. Rollback e rotazione

### 9.1 Rollback di un Deployment

```bash
kubectl -n "${NS}" rollout history deployment/flood-cloud-backend
kubectl -n "${NS}" rollout undo deployment/flood-cloud-backend              # alla revisione precedente
kubectl -n "${NS}" rollout undo deployment/flood-cloud-backend --to-revision=<N>
kubectl -n "${NS}" rollout status deployment/flood-cloud-backend --timeout=5m
```

Valido per backend, backoffice, stats-service e worker (il worker usa `Recreate`: il pod vecchio si ferma prima del nuovo). Attenzione:

- `rollout undo` riporta il template dei pod (immagine, annotazioni), **non** i valori dei Secret né il ConfigMap: il Secret si aggiorna prima dei manifest. Per tornare a un valore precedente di un secret aggiungere una nuova versione con il valore vecchio e rilanciare la pipeline.
- Il rollback «vero» è un **revert del commit** su `main` (la pipeline rilascia lo stato precedente): il repository resta la fonte di verità. Un `rollout undo` manuale sarà sovrascritto dal prossimo deploy.
- **Spegnere le statistiche** senza rollback del codice: rimettere in commento `STATS_SERVICE_URL` e `STATS_TOKEN_KEY_ID` in `backend/k8s/configmap.yaml` e rilasciare: le route rispondono `503 STATS_UNAVAILABLE` e il resto del sistema non è toccato.
- Lo stato dei dati non si «ritira»: `migrate:crm` e la creazione degli indici non hanno un comando inverso (sono idempotenti e non distruttivi).

### 9.2 Rotazione della chiave del token interno

Vedi 5.2.

### 9.3 Rotazione della password dell'utente Atlas

Lo stats-service usa l'utente del backend, quindi la rotazione è una sola e va propagata a **tre** secret (`MONGODB_URI` e `MONGODB_ANALYTICS_URI` del backend, `MONGODB_STATS_URI` dello stats-service). Senza interruzione, creando un secondo utente:

1. In Atlas crea un nuovo utente con gli stessi privilegi dell'attuale (password nuova, nome diverso).
2. Aggiungi una nuova versione a ciascun secret con la nuova stringa (da shell, senza passare il valore sulla riga di comando: `read -rs` e `printf '%s'`, come in 4.1); per lo stats-service si può copiare dal secret del backend come in 4.3.
3. Fai ripartire entrambi i componenti: `gh workflow run backend.yml --ref main` e `gh workflow run stats-service.yml --ref main` (test, poi deploy; il cambio del valore cambia l'impronta dei segreti e riavvia i pod).
4. Verifica le statistiche (8.3) e i log; poi **elimina il vecchio utente** in Atlas e disabilita le vecchie versioni dei secret (`gcloud secrets versions disable …`).

Il worker ha un proprio utente e un proprio secret (`einvoicing-worker.yml`). Attenzione: l'utente del backend è oggi condiviso con il legacy (D-02): ruotarlo richiede di aggiornare anche il legacy; la decisione sulla rotazione (`doc/Tasks.md` 0.6.1) spetta all'utente.

---

## 10. Da decidere / da chiedere

Non determinabili dal repository o decisioni aperte. Non vanno risolte «a occhio».

1. **NetworkPolicy**: il cluster `flood-software` ha Dataplane V2 o il componente di network policy attivo? Il repository non lo dice. Se no, decidere se abilitarlo (con possibile riavvio dei nodi) **prima** del rilascio dello stats-service.
2. **Utente di sola lettura per lo stats-service**: non previsto (decisione del 2026-12-03, rischio residuo accettato in 3.2). Da riconsiderare solo se si vuole la garanzia a livello di database.
3. **Utente Atlas del backend**: continuare con l'utente condiviso con il legacy (`readWriteAnyDatabase`, D-02) o crearne uno dedicato? Rotazione delle credenziali Atlas (`doc/Tasks.md` 0.6.1): decisione dell'utente.
4. **Accesso di rete ad Atlas**: come raggiunge Atlas il cluster GKE (IP statico di Cloud NAT, IP dei nodi, peering/Private Service Connect)? Verificare che la IP access list copra anche i nuovi pod dello stats-service e del worker.
5. **Nodo analytics**: esiste già su `cluster0`? Dimensionamento e tag (`nodeType:ANALYTICS`) da confermare in Atlas.
6. **Utente Atlas del worker fatture**: il ruolo personalizzato descritto in `doc/Technical-Guide.md` §13 va creato da chi gestisce Atlas; non è nel repository.
7. **`LEGACY_PASSWORD_PEPPER`**: origine del valore (quello del legacy, per non invalidare gli hash esistenti): chi lo detiene? Il repository non lo contiene e non va copiato dal legacy in documenti o repository.
8. **Valori dei provider ancora «TO BE SET»** nel ConfigMap del backend: `DOJO_RESELLER_ID`, `DOJO_SOFTWARE_HOUSE_ID`, `TSH_AUTH_BASE_URL`, `TSH_API_BASE_URL`, `TSH_TEST_*`. Chiavi opzionali da richiedere/creare: `CERVED_API_KEY` (nuova, non quella del legacy), `GOOGLE_MAPS_API_KEY`, `SATISPAY_PUBLIC_KEY`.
9. **Chiavi del worker fatture**: `CREDENTIALS_PUBLIC_KEY` / `CREDENTIALS_PUBLIC_KEY_ID` (backend) e `CREDENTIALS_PRIVATE_KEY` / `CREDENTIALS_PRIVATE_KEY_ID` (worker): coppia X25519 da generare solo quando si decide di abilitare gli account Aruba; il passaggio a `WORKER_MODE=send` e a `ARUBA_ENVIRONMENT=production` è fuori da questo rilascio.
10. **Id della chiave del token interno** (`stats-1` è solo l'esempio del repository) e **replica policy** dei secret (qui `automatic`; la regione dei dati dei secret potrebbe essere vincolata).
11. **Repliche**: backend e backoffice sono a 1 replica per scelta dell'utente del 2026-11-24 («da alzare prima della messa in esercizio»). Con più repliche del backend i tetti «in corso» delle statistiche si moltiplicano. Decidere il numero al go-live.
12. **Workload Identity Federation esistente**: verificare che pool `github` e provider `flood-cloud` esistano come descritto, che l'`attribute-condition` sia stata ristretta a `main`/`push`/`workflow_dispatch` (2.5) e che il service account `gke-github-pipeline-action-flo@…` abbia il binding `workloadIdentityUser` verso il repository. Il numero di progetto per `GCP_WIF_PROVIDER` non è nel repository.
13. **Condizione `secretAccessor`**: estensione ai prefissi `flood-cloud-stats-service-` e `flood-cloud-einvoicing-worker-` (2.6); stato attuale del binding non verificabile dal repository.
14. **`artifactregistry.writer`** per il service account delle pipeline: il documento tecnico cita `container.admin`, `container.clusterAdmin` e `storage.admin` ma non il ruolo di Artifact Registry; verificare che possa pubblicare in `floodsoftware`.
15. **Ruoli delle pipeline**: mantenere il service account esistente con ruoli su tutto il progetto (decisione del 2026-11-24) o passare all'alternativa a minimo privilegio proposta dalla revisione di sicurezza.
16. **Certificati e DNS**: la mappa `floodsoftware-cloud-map` copre `api-core.floodsoftware.cloud` e `portal.floodsoftware.cloud`? I record DNS puntano a `flood-ip`? Chi gestisce la zona `floodsoftware.cloud`?
17. **Gateway esistente**: `flood-gateway` nel namespace `default` ha già i listener `http` e `https` con `allowedRoutes.namespaces.from: All`? Il repository lo assume ma non lo definisce.
18. **Protezione del branch `main`** su GitHub (revisioni obbligatorie, check richiesti): non è definita nel repository. Dato che il merge su `main` rilascia in produzione, va deciso (e vale per la condizione WIF sul ref `main`).
19. **Chi esegue i tool** (`ensure:stats-indexes`, `migrate:*`) e con quali permessi `kubectl` (`pods/exec` nel namespace `flood-v2`): il repository non prescrive un ambiente di esecuzione; qui si usa `kubectl exec` sul pod del backend o un pod usa-e-getta.
20. **Finestra per `ensure:stats-indexes`** sui gruppi grandi (milioni di vendite o di movimenti di magazzino): orario concordato con chi gestisce Atlas per l'impatto sul primario.
21. **Incoerenza nella documentazione**: `doc/Technical-Guide.md` §12 («Cluster e rete») cita ancora il timeout di risposta verso il backend a 75 s; il manifest `backend/k8s/backendpolicy.yaml` (fonte di verità qui) ha **960 s** dal passo ST7b. Da allineare quando l'utente autorizza la modifica dei documenti.
22. **Impostazione «Accesso MCP»** (politica di sicurezza, PSA): chi la accende e quando; è spenta di default.
