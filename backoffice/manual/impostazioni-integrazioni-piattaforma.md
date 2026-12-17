---
id: impostazioni-integrazioni-piattaforma
title: Integrazioni di piattaforma
order: 81
parent: impostazioni-gruppo
entries: [group-settings-integrator-grants, integrator-grants-new]
---

Un **integratore di piattaforma** (per esempio **Flood Pay**) è un terzo che può **leggere il conto di un tavolo** dal codice del suo QR e **registrare un pagamento**. Non vede nessun gruppo finché **il gruppo non gli dà il consenso**. La sezione **Integrazioni di piattaforma** della scheda del gruppo è il posto dove decidi **chi** può farlo, **che cosa** può fare e **per quali punti vendita**.

La sezione è per l'**amministratore del gruppo (SA)**. Anche l'amministratore di piattaforma e il rivenditore (dealer) possono lavorarci, **per conto del cliente**: in quel caso il sistema segnala il fatto all'amministratore del gruppo (vedi più sotto). Gli amministratori di azienda e di punto vendita non la vedono.

## Leggere l'elenco dei consensi
<!-- entries: group-settings-integrator-grants -->

L'elenco mostra, dal più recente, un consenso per riga:

- **Integratore**: il nome;
- **Permessi**: che cosa può fare (*Lettura conti dei tavoli*, *Lettura pagamenti al tavolo*, *Pagamenti al tavolo*);
- **Punti vendita**: *Tutti i punti vendita* (anche quelli che aggiungerai in futuro) oppure il numero dei punti scelti;
- **Autorizzato da**: il ruolo di chi ha dato il consenso, con il bollino **per conto del cliente** quando a farlo è stato l'amministratore di piattaforma o il rivenditore;
- **Stato**: *Attivo* o *Revocato*; un consenso revocato resta nella storia;
- le date di concessione e di ultima modifica (o di revoca).

Puoi filtrare per **Stato**. L'elenco è diviso in pagine.

Un consenso ha **effetto immediato e senza memoria**: ogni richiesta dell'integratore è giudicata al momento, in base a ciò che l'integratore può fare al massimo, a ciò che hai concesso tu e ai punti vendita scelti (quelli finiti nel cestino non contano). Revocare, togliere un permesso, sospendere il gruppo o mettere un punto vendita nel cestino valgono dalla richiesta successiva.

## Autorizzare un integratore
<!-- entries: integrator-grants-new -->

1. Premi **Autorizza un integratore**.
2. In **Integratore** scegli tra quelli attivi: vedi la **ragione sociale** e la **versione dei termini**.
3. In **Che cosa può fare** spunta i permessi: compaiono solo quelli che l'integratore può ricevere. Ne serve almeno uno.
4. In **Punti vendita** lascia **Tutti i punti vendita** oppure toglila e scegli **Solo questi punti vendita**.
5. Premi **Autorizza**.

Per ogni integratore esiste **un solo consenso attivo** nel gruppo: se esiste già vedi *Questo integratore è già autorizzato: modifica il consenso esistente*. Un consenso revocato non conta: se ne può fare uno nuovo.

> [!WARNING]
> Con il permesso **Pagamenti al tavolo** l'integratore può registrare pagamenti sui tavoli dei punti vendita scelti. Concedilo solo a un integratore di cui ti fidi e, se serve, limitalo ai punti vendita giusti.

## Modificare o revocare un consenso

Dalle **Azioni** della riga:

- **Modifica**: cambia i permessi e/o i punti vendita. L'integratore non si cambia: per un altro integratore crea un consenso nuovo. Il pulsante **Salva** si accende solo se cambi qualcosa.
- **Revoca**: l'integratore perde subito l'accesso ai tavoli del gruppo. Una finestra ti chiede la conferma. Puoi autorizzarlo di nuovo quando vuoi.

## Quando agisce l'amministratore di piattaforma o il rivenditore
<!-- entries: groups -->

L'amministratore di piattaforma e il rivenditore possono autorizzare, modificare e revocare **per conto del cliente**. In quel caso:

- ogni finestra chiede **la tua password**, anche per revocare, e spiega che l'amministratore del gruppo sarà avvisato;
- il consenso porta il bollino **per conto del cliente**, visibile al gruppo;
- l'amministratore del gruppo vede un avviso nella sua Home e deve confermare di avere controllato.

Tu non vedi né l'avviso né il pulsante **Presa visione**.

## Controllare le modifiche fatte per tuo conto
<!-- entries: account-group -->

Se sei l'**amministratore del gruppo** e Flood o il rivenditore hanno autorizzato, modificato o revocato un integratore per conto tuo:

1. Nella **Home** compare l'avviso *Un integratore è stato modificato per conto tuo*, con il collegamento **Vai alle integrazioni da controllare**.
2. Si apre la sezione con l'elenco filtrato su **Solo da verificare**: le righe da controllare hanno il bollino **Da verificare**.
3. Controlla che quello che è stato fatto sia giusto. Se non lo è, modifica o revoca il consenso.
4. Nelle **Azioni** della riga premi **Presa visione**: compare *Presa visione registrata.* e l'avviso sparisce quando non resta nulla da controllare.

La presa visione si registra nel [registro attività](manual:registro-attivita) (*Presa visione di un consenso a un integratore*).

## Il registro attività

Ogni consenso dato, modificato o revocato compare nel [registro attività](manual:registro-attivita) del gruppo con il nome dell'integratore, i permessi, quanti punti vendita e se è stato fatto per conto del cliente. Le richieste dell'integratore compaiono con l'attore **Integratore**.
