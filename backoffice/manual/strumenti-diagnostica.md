---
id: strumenti-diagnostica
title: Diagnostica
order: 63
parent: strumenti
entries: [diagnostics]
---

La pagina **Diagnostica** mostra i **dispositivi dei punti vendita**: una riga per ogni cassa, palmare, kiosk o altro dispositivo, con le versioni installate, l'ultimo scaricamento dei dati e lo stato della chiave di negozio. Serve a capire in fretta **quale dispositivo non è aggiornato o non si collega più**. È una pagina di **sola lettura**: non cambia niente nei dispositivi.

I dispositivi che vedi sono quelli dei punti vendita che puoi gestire.

## Trovare un dispositivo

Sopra la tabella ci sono i filtri. Si applicano subito e restano nell'indirizzo della pagina, così puoi copiarlo e condividerlo.

- **Cerca**: scrivi una parte del nome del punto vendita o del dispositivo. Maiuscole e minuscole non contano.
- **Azienda** e **Punto vendita**: compaiono quando lavori su un gruppo scelto. Scegliendo un'azienda, i punti vendita proposti sono solo i suoi.
- **Tipo**: **Cassa**, **Palmare**, **Comanda**, **Palmare di sala**, **Self ordering**, **Lista d'attesa**, **Display esterno**, **Kiosk** o **TGM**.

Se nessuna riga corrisponde vedi **Nessun dispositivo**: togli qualche filtro.

> [!NOTE]
> Se lavori su più gruppi, i gruppi di prova (demo) non compaiono finché non scegli proprio quel gruppo.

## Leggere la tabella

Per ogni dispositivo trovi:

| Colonna | Che cosa è |
|---|---|
| **Gruppo**, **Azienda**, **P.IVA**, **Punto vendita** | Dove si trova il dispositivo (il gruppo compare solo se non ne hai scelto uno) |
| **Dispositivo**, **Tipo** | Il nome e il tipo |
| **Versione Flood** | La versione del programma installata |
| **Server** | **Sì** se il dispositivo fa da server del punto vendita |
| **Sistema**, **Versione sistema**, **Modello** | Il sistema operativo e il modello |
| **Ultimo download** | Quando il dispositivo ha scaricato i dati l'ultima volta |
| **Ultima sessione** | L'ultima sessione di lavoro registrata |
| **Chiave di negozio** | **Attiva** se il dispositivo ha una chiave di negozio attiva, **Nessuna** altrimenti |
| **Ultimo uso chiave**, **Versione app negozio** | Quando e con quale versione ha lavorato l'ultima volta con la chiave |

Un trattino (—) significa che il dato non è disponibile. Le date sono nel tuo fuso. Se sono molte righe, usa la paginazione in fondo e scegli quante righe vedere per pagina.

> [!TIP]
> Un **Ultimo download** molto vecchio, o una **Versione Flood** più bassa delle altre casse dello stesso punto vendita, sono i segnali tipici di un dispositivo che va controllato.

## Esportare l'elenco

Con **Esporta** salvi un file con le stesse colonne, da aprire con un foglio di calcolo: scegli **CSV** oppure **Excel (XLSX)** dal menu. Il file rispetta i **filtri** che hai scelto, non la pagina in cui sei: contiene tutte le righe filtrate.

- Mentre il file si prepara il pulsante resta occupato e la pagina annuncia **Esportazione in corso…**.
- Se i dati sono troppi vedi **Troppe righe da esportare: restringi i filtri e riprova.**: restringi per azienda, punto vendita o tipo.
- Se hai chiesto più file in pochi istanti vedi **Un'esportazione è già in corso o hai raggiunto il limite: riprova tra poco.**
- Se i filtri non sono accettati vedi **I filtri scelti non permettono l'esportazione: controllali e riprova.** Per ogni altro problema vedi il messaggio generico di errore.

## Se la pagina non carica

Se la lettura non riesce vedi **Impossibile caricare la diagnostica** con il pulsante per riprovare.
