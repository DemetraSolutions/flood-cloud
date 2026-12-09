---
id: strumenti-fatturazione-elettronica
title: Fatturazione elettronica
order: 66
parent: strumenti
entries: [e-invoicing]
---

La pagina **Fatturazione elettronica** contiene l'**account Aruba** con cui la piattaforma invia le fatture elettroniche delle aziende che usano l'hub di Flood. L'account è quello della piattaforma (**Account Flood**). Qui non vedi l'elenco degli invii: la pagina serve solo a gestire le credenziali e i limiti dell'account. Le fatture rifiutate o con un errore di invio si controllano in [Documenti in errore](entry:error-documents).

## Impostare l'account Aruba

1. Apri **Strumenti › Fatturazione elettronica**.
2. Controlla l'**Hub**: è l'identificativo da indicare nelle aziende. Non si modifica.
3. Accendi **Attivo** per permettere gli invii.
4. Scrivi lo **Username** (senza spazi, al massimo 100 caratteri) e la **Password**.
5. Imposta gli **Invii massimi all'ora** (da 1 a 1000) e, se vuoi, gli **Invii massimi all'anno** (vuoto significa nessun limite).
6. Premi **Salva**. Compare **Account salvato.**

Quando la pagina si apre per la prima volta i limiti propongono 55 invii all'ora e 10.000 all'anno.

### La password

La password è obbligatoria al primo salvataggio. Viene **cifrata** e **non si può più leggere**, nemmeno da te. Il campo resta sempre vuoto e sotto trovi **Impostata: lascia vuoto per non cambiarla**. Per cambiarla scrivine una nuova; se la lasci vuota resta quella di prima.

## Rimuovere l'account

Il pulsante **Rimuovi account** compare solo se l'account è già configurato.

1. Premi **Rimuovi account**.
2. La pagina chiede **Rimuovere l'account?** e avverte che l'account Aruba e la sua password cifrata saranno eliminati.
3. Conferma con **Rimuovi account**. Compare **Account rimosso.**

> [!WARNING]
> Dopo la rimozione le fatture di questo hub **non potranno essere inviate** finché non ne imposti un altro.

## Errori e avvisi

| Messaggio | Cosa fare |
|---|---|
| **L'account è stato modificato da un altro utente: ricarica prima di salvare.** | Premi **Ricarica** per leggere la versione aggiornata, poi rifai la modifica. |
| Errore sotto **Username** (per esempio già usato da un altro account) | Scegli uno username diverso. |
| **Cifratura delle credenziali non configurata sul server.** | Il servizio non è pronto a salvare le credenziali: avvisa l'assistenza. |
| **Impossibile caricare l'account** | Usa il pulsante per riprovare. |
