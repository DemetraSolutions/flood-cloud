---
id: utenti
title: Utenti
order: 12
entries: [users, users-new, platform-users-new, user-tab-access, user-tab-scope, user-tab-permissions, user-tab-pos, user-tab-shifts, users-print-code, users-duplicate, users-permissions-transfer]
---

Gli **Utenti** sono le persone che hanno un accesso: chi usa il backoffice e chi usa le app di vendita. In questa pagina li cerchi, ne controlli lo stato e apri la scheda di ciascuno per vederne i dati, il ruolo, il perimetro e i permessi. Vedi solo gli utenti del tuo perimetro e di rango uguale o inferiore al tuo.

## L'elenco degli utenti
<!-- entries: users -->

L'elenco mostra, per ogni utente, **Nome utente**, **Nome e cognome**, **E-mail**, **Ruolo**, **Stato** e **Creato il**. Il nome utente apre la scheda.

Per restringere l'elenco usa i filtri in alto:

- **Cerca**: scrivi il testo da cercare tra gli utenti;
- **Ruolo**: **Tutti i ruoli** oppure un ruolo;
- **Stato**: **Attivo** o **Disattivato**;
- **Mostra il cestino**: mostra gli utenti nel cestino (stato **Nel cestino**) invece di quelli normali.

I filtri e l'ordine restano nell'indirizzo della pagina, quindi puoi copiarlo e condividerlo. Per ordinare clicca sull'intestazione di **Nome utente**, **Nome e cognome**, **E-mail**, **Ruolo** o **Creato il** (un secondo clic inverte il verso). Le pagine lunghe si scorrono con i pulsanti della paginazione in fondo.

> [!NOTE]
> Il tuo utente compare nell'elenco ma non ha azioni di riga: i tuoi dati si modificano dal [Profilo](manual:profilo).

### I ruoli

Il **Ruolo** decide che cosa un utente vede e può fare:

| Ruolo | A chi serve |
|---|---|
| **Amministratore di gruppo** | gestisce un gruppo intero |
| **Amministratore di azienda** | gestisce una o più aziende del gruppo |
| **Amministratore di punto vendita** | gestisce uno o più punti vendita |
| **Operatore** | lavora nelle app di vendita |

> [!NOTE]
> Gli utenti con ruolo **Operatore** usano le app di vendita e **non possono accedere al backoffice**.

#### I ruoli della piattaforma
<!-- entries: groups -->

| Ruolo | A chi serve |
|---|---|
| **Amministratore di piattaforma** | gestisce tutta la piattaforma |
| **Dealer** | gestisce i gruppi dei propri clienti |

### Gestire più gruppi
<!-- entries: groups -->

Se non hai ancora scelto un gruppo di lavoro, l'elenco mostra gli utenti di **tutti** i gruppi che puoi vedere, con la colonna **Gruppo** (il nome apre la scheda del gruppo). Scegliendo un gruppo con il selettore in alto, l'elenco mostra solo gli utenti di quel gruppo. Per creare un utente di gruppo devi aver scelto prima il gruppo: la pagina te lo ricorda con *Scegli un gruppo con il selettore in alto per creare un utente*. Come si sceglie il gruppo è spiegato in [Scegliere il gruppo di lavoro](manual:gruppi#scegliere-il-gruppo-di-lavoro).

## Creare un utente
<!-- entries: users-new -->

1. Nell'elenco premi **Nuovo utente**.
2. Compila la scheda **Anagrafica**: nome, cognome, email, telefono e lingua sono facoltativi; puoi aggiungere una **Descrizione** e un'immagine.
3. Apri la scheda **Accesso** e scrivi il **Nome utente**, una **Password provvisoria** (o premi **Genera una password casuale**), scegli il **Ruolo** e lo **Stato**.
4. Apri la scheda **Perimetro** e indica a quali aziende o punti vendita ha accesso (vedi sotto).
5. Premi **Crea utente**.

Dopo il salvataggio vedi *Utente creato* e si apre la scheda del nuovo utente.

**Nome utente.** Può contenere lettere senza accenti, cifre e i segni `. _ @ + -`, da 3 a 64 caratteri. È unico in tutta la piattaforma, senza distinguere maiuscole e minuscole. Mentre scrivi il backoffice controlla la disponibilità: *Nome utente disponibile* oppure *Nome utente già in uso*. Se il controllo non riesce (*Impossibile verificare la disponibilità*) verrà rifatto al salvataggio.

**Password provvisoria.** Da 12 a 128 caratteri, diversa dal nome utente. L'utente dovrà cambiarla al primo accesso. Se la generi con **Genera una password casuale**, la vedi **una sola volta**: copiala con **Copia** e comunicala all'utente, perché non verrà più mostrata.

**PIN.** Facoltativo, da 3 a 6 cifre. Con **Solo login** l'utente accede all'app di cassa con il solo PIN. Il PIN non viene mai mostrato.

**Ruoli che puoi assegnare.** Nell'elenco **Ruolo** vedi solo i ruoli che ti è permesso dare: il tuo stesso livello e quelli sotto di te, tra amministratore di gruppo, di azienda, di punto vendita e operatore.

> [!NOTE]
> Alla creazione i **Permessi** (e i **Permessi app**, se compaiono) non si compilano: l'utente riceve i valori predefiniti del suo ruolo. Si cambiano poi dalla sua scheda. Con **Duplica** invece vengono copiati dall'utente originale.

Errori frequenti:

| Messaggio | Che cosa fare |
|---|---|
| *Campo obbligatorio* | Compila il campo segnalato. La scheda con errori mostra il numero degli errori; apri quella scheda. |
| *Nome utente già in uso* | Scegli un altro nome utente. |
| *La password è troppo corta* / *non può essere uguale al nome utente* | Cambia la password provvisoria. |
| *Valore non corretto* su un'azienda o un punto vendita | Quel perimetro non è tra quelli che puoi assegnare: sceglilo dall'elenco. |
| *Non puoi modificare questo utente* | Il ruolo o i permessi dell'utente superano i tuoi. |

### I ruoli che assegnano la piattaforma e i dealer
<!-- entries: groups -->

L'amministratore di piattaforma e il dealer assegnano, in un gruppo, amministratore di gruppo, di azienda, di punto vendita e operatore.

## Duplicare un utente
<!-- entries: users-duplicate -->

Per creare un utente simile a uno che esiste già, nel menu **Azioni** della riga (o in testa alla scheda dell'utente) premi **Duplica**. Si apre il modulo di **creazione**, già compilato con i dati dell'utente: **ruolo**, **perimetro** (aziende, punti vendita, servizi), **permessi**, **abilitazioni e preferenze delle app di vendita**, **turni**, nome, cognome e descrizione. Non si copiano il **nome utente** e la **password** (li scegli tu), l'**e-mail**, il **telefono**, il **PIN** e l'immagine; **Solo login** resta spento e lo stato è **Attivo**.

Controlla i dati, scegli nome utente e password provvisoria e premi **Crea utente**: nulla viene creato prima. Il server controlla come per ogni nuovo utente: se il ruolo, il perimetro o i permessi copiati superano i tuoi, il modulo te lo segnala sui campi e li correggi prima di salvare. Il pulsante **Duplica** compare se puoi creare utenti.

Se l'originale ha permessi che tu stesso non puoi concedere (moduli, permessi della cassa, tetto dello sconto, dispositivi), nella copia vengono **tolti** e un riquadro in alto al modulo li elenca: così la creazione non viene rifiutata per intero e, se serve, li assegna poi chi può.

## Creare un utente della piattaforma
<!-- entries: platform-users-new -->

Gli utenti della piattaforma (ruoli **Amministratore di piattaforma** e **Dealer**) non appartengono a un gruppo. Si creano dall'elenco senza gruppo di lavoro: premi **Nuovo utente** e compili la scheda come per gli altri utenti. Nell'elenco **Ruolo** trovi solo i due ruoli di piattaforma e nessun perimetro da scegliere.

> [!TIP]
> Per creare un dealer con la sua anagrafica usa [Dealer](entry:dealers-new): crea insieme la ragione sociale e l'utente di accesso.

## Aprire un utente

Apri la scheda dal nome utente. In testa alla scheda trovi il nome utente e lo stato. Se non puoi modificare l'utente la scheda è di sola lettura: *Non hai il permesso di modificare questo utente*, con il pulsante **Torna all'elenco**.

## Modificare un utente
<!-- entries: users-update -->

1. Apri la scheda dal nome utente.
2. Cambia i dati nelle schede e premi **Salva**. Il pulsante resta disattivato finché non cambi qualcosa.
3. Vedi *Utente aggiornato*.

Per modificare, reimpostare o cancellare un utente devi avere almeno tutti i suoi permessi: un collega con meno permessi non può toccare uno con più permessi.

> [!WARNING]
> Se cambi il ruolo, il perimetro, lo stato o i permessi, l'utente viene **disconnesso da tutte le sessioni** e dovrà accedere di nuovo.


### Cambiare il PIN di un utente

Nella scheda **Accesso**, sezione **PIN**, vedi se l'utente ha un PIN (*PIN impostato* / *PIN non impostato*). Con **Imposta PIN** o **Cambia PIN** scrivi il nuovo PIN (da 3 a 6 cifre); con **Rimuovi PIN** lo togli dopo conferma. Il PIN si salva subito, senza premere **Salva** e senza chiudere le sessioni dell'utente.

## Azioni sugli utenti
<!-- entries: users-update, users-trash, users-delete -->

Le azioni si trovano nel menu **Azioni** di ogni riga e nei pulsanti in testa alla scheda. Compaiono solo se il tuo profilo le permette e non sul tuo stesso utente. Ogni azione chiede una conferma e al termine mostra l'esito.

### Reimpostare la password
<!-- entries: users-update -->

Scegli **Reimposta password**, scrivi una nuova **password provvisoria** (da 12 a 128 caratteri, diversa dal nome utente) o generala, e conferma. L'utente dovrà cambiarla al prossimo accesso e le sue sessioni terminano. Se l'accesso era bloccato per troppi tentativi sbagliati, il blocco viene tolto.

### Disattivare e riattivare
<!-- entries: users-update -->

**Disattiva** (*Disattivare l'utente «…»? Le sue sessioni terminano.*) impedisce l'accesso senza cancellare nulla: l'utente passa a **Disattivato**. **Attiva** lo riporta a **Attivo**.

### Spostare nel cestino e ripristinare
<!-- entries: users-trash -->

**Sposta nel cestino** toglie l'utente dall'uso: le sue sessioni terminano e non compare più nell'elenco normale. Lo ritrovi con il filtro **Mostra il cestino** e lo riporti in uso con **Ripristina**.

### Eliminare definitivamente
<!-- entries: users-delete -->

Si può eliminare solo un utente che è già nel cestino, con **Elimina**. Per confermare devi scrivere il suo nome utente.

> [!WARNING]
> L'eliminazione definitiva **non si può annullare**. Se non sei sicuro, lascia l'utente nel cestino o disattivalo.

### Agire su più utenti
<!-- entries: users-trash -->

Spunta gli utenti nella prima colonna (o **Seleziona tutti gli utenti della pagina**) e usa **Sposta nel cestino** oppure, se stai guardando il cestino, **Ripristina**. Al termine vedi *Operazione completata su N utenti*; se per alcuni non è riuscita, una finestra elenca quali e perché.

## Stampare il codice a barre di un utente
<!-- entries: users-print-code -->

Nella scheda di un utente, il pulsante **Stampa codice a barre** apre la pagina di stampa di un'etichetta di **90 × 36 mm** con il codice a barre dell'**identificativo** dell'utente (per esempio per un badge). Il pulsante c'è se il tuo profilo può leggere gli utenti; la stampa non modifica l'utente.

Scegli il **Numero di copie** (da 1 a 100): ogni copia esce su una pagina grande come l'etichetta. Vedi l'**Anteprima**; **Stampa** apre la finestra di stampa del browser, dove scegli la stampante delle etichette e lasci i margini a **Nessuno**.

## Le schede dell'utente

La scheda utente ha sei sezioni, in alto: **Anagrafica**, **Accesso**, **Perimetro**, **Permessi**, **Permessi app** e **Turni**. Le schede con errori mostrano il numero di errori; all'invio apri quella con il problema.

### Anagrafica

Contiene avatar, nome, cognome, email, telefono, lingua e descrizione. La casella **Nascondi dalle statistiche** fa sì che l'utente non compaia nelle statistiche.

### Accesso
<!-- entries: user-tab-access -->

Contiene il **Nome utente**, il **Ruolo**, lo **Stato** e **Solo login**. La sezione **PIN** dice se l'utente ha un PIN (*PIN impostato* / *PIN non impostato*).

### Perimetro
<!-- entries: user-tab-scope -->

Il perimetro dice quali dati vede l'utente. Dipende dal ruolo:

- **Amministratore di azienda**: una o più **Aziende**;
- **Amministratore di punto vendita** e **Operatore**: uno o più **Punti vendita**;
- gli altri ruoli non hanno un perimetro (*Questo ruolo non ha un perimetro da scegliere*).

Se il gruppo ha il modulo **Servizi** attivo, per i ruoli amministrativi trovi anche i **Servizi erogati**.

#### Scegliere il perimetro
<!-- entries: users-update, users-new -->

Scegli le aziende o i punti vendita adatti al ruolo. Se puoi leggere le aziende, **Filtra i punti vendita per azienda** ti aiuta a trovare i punti vendita. Puoi assegnare solo aziende e punti vendita che rientrano nel tuo perimetro.

> [!NOTE]
> Se cambi il ruolo, scegli di nuovo anche il perimetro adatto al nuovo ruolo.

### Permessi di un utente
<!-- entries: user-tab-permissions -->

La matrice dei permessi stabilisce, per ogni area del backoffice, se l'utente può **leggere** (casella **Lettura**) e se può **scrivere** (casella **Scrittura**: creare, modificare, eliminare). Le aree sono: **Gruppi**, **Utenti**, **Aziende**, **Punti vendita**, **Documenti**, **Prodotti**, **Calendario**, **Magazzino**, **Contatti**, **Fidelity**, **Impostazioni**, **Statistiche**, **CRM** e **Registro attività** (solo lettura). La casella **Gestisce i permessi degli altri utenti** dice se l'utente può a sua volta cambiare i permessi.

Alla creazione si applicano i permessi predefiniti del ruolo.

#### Esportare e importare i permessi
<!-- entries: users-permissions-transfer -->

Gli amministratori di piattaforma, i dealer e gli amministratori di gruppo trovano in testa alla scheda il menu **Permessi**, per portare i permessi di un utente su un altro, anche di un altro gruppo.

1. **Esporta permessi (JSON)** scarica il file `<ruolo>-permessi.json` con la matrice dei permessi e i dati della cassa **come li vedi nel modulo** (anche se non li hai ancora salvati).
2. Apri l'altro utente e scegli **Importa permessi (JSON)**: indica il file (al massimo 256 KB).
3. Il file **riempie solo il modulo**: controlla, poi premi **Salva**.

L'importazione accetta solo le voci che conosce: quelle sconosciute o con un valore non valido si ignorano. Gli **elenchi** dei preferiti e i **listini** di un altro gruppo, che qui non esistono, si tolgono. Se il file è di un utente con un ruolo diverso, si applica ciò che vale per il ruolo di questo utente. Un permesso che non puoi concedere resta com'era. Un riquadro sopra il modulo elenca tutto ciò che è stato ignorato o tolto. Se il file non è valido compare un messaggio (*Il file non è un JSON valido*, *Il file è troppo grande*, *Il file non contiene i permessi di un utente di Flood Cloud*).

> [!WARNING]
> Salvare permessi diversi disconnette l'utente da tutte le sessioni.

#### Gli utenti della piattaforma e i permessi
<!-- entries: groups -->

L'**Amministratore di piattaforma** e il **Dealer** hanno sempre tutti i permessi e la loro matrice non si modifica.

#### Modificare i permessi
<!-- entries: users-permissions -->

1. Apri la scheda dell'utente e poi **Permessi**.
2. Spunta o togli le caselle.
3. Premi **Salva**.

Non puoi concedere un permesso che non hai tu: la casella riporta *Non puoi concedere questo permesso: non lo hai*.

> [!WARNING]
> Cambiare i permessi disconnette l'utente da tutte le sessioni: dovrà accedere di nuovo.

### Permessi delle app di vendita
<!-- entries: user-tab-pos -->

La scheda **Permessi app** riguarda la cassa e il palmare. Compare solo se il gruppo ha il modulo **Cassa** attivo e solo per gli amministratori di gruppo, di azienda e di punto vendita. Alla creazione si applicano i valori predefiniti del ruolo.

La scheda contiene:

- **App abilitate**: quali app può usare l'utente;
- **Permessi delle app**, in gruppi (**Vendita e sconti**, **Scontrini e chiusure**, **Tavoli e sale**, **Prodotti e comande**): per esempio sconti, annullo dello scontrino, chiusura fiscale, gestione dei tavoli. **Sconto massimo (%)** e **Percentuale di servizio (%)** (da 0 a 100; vuoto per nessun limite) limitano gli sconti e il servizio. **Cassa automatica** regola le operazioni sui dispositivi di cassa automatica;
- **Preferenze dell'interfaccia**: aspetto e comportamento dell'app (banco, prodotti, tavoli e sale, asporto e consegna, palmare);
- **Listini**: i **Listini utilizzabili** dall'utente e quello **Selezionato di default**. Il **Listino di partenza della cassa** lo scrive la cassa stessa.

#### Modificare i permessi delle app
<!-- entries: users-permissions -->

Le **App abilitate** e i **permessi delle app** li modifichi dopo la creazione, e solo tra quelli che possiedi: un amministratore di azienda o di punto vendita non può alzare il tetto di sconto oltre il proprio.

> [!WARNING]
> Cambiare i permessi delle app disconnette l'utente da tutte le sessioni.

#### Modificare le preferenze dell'interfaccia
<!-- entries: users-update -->

Le **preferenze dell'interfaccia** e i **listini** si modificano dopo la creazione, come gli altri dati dell'utente.

### Turni
<!-- entries: user-tab-shifts -->

La scheda **Turni** registra i giorni e le fasce orarie di lavoro dell'utente, usati quando **Turni attivi** è acceso.

- **Settimane**: la **Settimana predefinita** (senza date) vale sempre, e ce n'è una sola; le altre settimane valgono nell'intervallo **Dal** – **Al** indicato e non si sovrappongono.
- Ogni **Giorno lavorativo** ha una o più fasce (inizio e fine).
- **Giorni speciali**: una data con **Giorno libero** oppure con proprie fasce. Un giorno speciale prevale sulle settimane.

#### Impostare i turni
<!-- entries: users-update, users-new -->

Attiva **Turni attivi** per usarli. Con **Aggiungi settimana** aggiungi una settimana con le sue date. Per ogni giorno spunta **Giorno lavorativo** e aggiungi una o più fasce con **Aggiungi fascia** (l'inizio precede la fine); **Rimuovi** toglie una fascia. **Aggiungi giorno speciale** crea un giorno speciale, **Rimuovi il giorno speciale** lo toglie.

Se due settimane con date si sovrappongono, o c'è più di una settimana predefinita, il salvataggio è rifiutato e il messaggio compare sulla settimana in questione.
