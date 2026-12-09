# French glossary

The words the hub's French dashboard and e-mails use, so every screen says the same thing the same way. Where the WordPress plugin already has a French word (`adapters/wordpress/languages/fixthisplz-fr_FR.po`), the hub reuses it; the "Source" column says so.

**Status: approved by the maintainer on 2026-11-30.** The French texts of step 7 follow it; changing a term here means replacing it in `packages/hub/src/ui/messages.fr.ts` and `packages/hub/src/server/notify/email-messages.ts`.

## Typography

- A narrow no-break space (U+202F) before `:`, `;`, `?` and `!`, and inside « » quotes: « Signalement ».
- The typographic apostrophe `’`, never `'`.
- Sentence case in titles and buttons, as in English: « Créer un projet », not « Créer Un Projet ».
- Buttons say what they do, with a verb in the infinitive: « Enregistrer », « Supprimer le signalement ».
- Numbers and dates come from `Intl` in `fr` (`25 nov. 2026, 14:30`); `#12` stays `#12`.
- "You" is « vous » everywhere.

## Terms

| English | French | Source | Note |
|---|---|---|---|
| Report (noun) | Signalement | Plugin | Never « rapport » or « ticket » |
| Report (verb), reporter | Signaler, auteur du signalement | Plugin (« Auteur ») | « la personne qui l’a signalé » in sentences |
| Inbox | Boîte de réception | | The rail's first entry |
| Triage | À trier | Spec | The rail's group of Inbox, Reports, Board |
| Reports (the list) | Signalements | Plugin | |
| Board | Tableau | Spec | |
| Project | Projet | Plugin | |
| Status, statuses | Statut, statuts | Plugin | |
| Priority | Priorité | Plugin | |
| New / Seen | Non vu / Vu | Plugin | The two locked statuses |
| Confirmed, In progress, Fixed, Won't fix, Duplicate | Confirmé, En cours, Corrigé, Ne sera pas corrigé, Doublon | Plugin | Default statuses |
| Low, Normal, High, Critical | Basse, Normale, Haute, Critique | Plugin | Default priorities (feminine: « la priorité ») |
| Done (a done status) | Traité | Spec | « Les signalements traités » |
| Resolved (the resolved status) | Résolu | | The one status a reporter could be told about |
| Assignee, assigned to | Responsable, attribué à | Spec, plugin | « Responsable » as a field label, « Attribué à » in sentences |
| Assign, unassigned | Attribuer, non attribué | Plugin | |
| Note, notes and history | Note, notes et historique | Plugin | Team notes on a report |
| Mention | Mention, mentionner | | « Ada vous a mentionné » |
| Screenshot | Capture d’écran | Plugin | |
| Page (the reported page) | Page | Plugin | |
| Description | Description | Plugin | |
| Settings | Réglages | Plugin | Hub settings and project settings |
| Profile | Profil | | « Votre profil » |
| Team, member, admin | Équipe, membre, admin | | « admin » stays short, as in English |
| Invitation, invite | Invitation, inviter | | |
| Sign in, sign out | Se connecter, se déconnecter | | « Connexion » as a page title |
| Session | Session | | |
| Password | Mot de passe | | |
| Sign-in link | Lien de connexion | | |
| Notification, the bell | Notification, la cloche | | |
| Webhook | Webhook | Plugin | Unchanged |
| E-mail | E-mail | | « Adresse e-mail » for the field |
| Widget | Widget | | Unchanged |
| Public key | Clé publique | | The project's `pk_` key |
| Allowed sites (origins) | Sites autorisés | | |
| Masking | Masquage | | |
| Review link | Lien de test | | The link that opens a report even when the button is hidden |
| Report dialog | Fenêtre de signalement | | The widget's dialog |
| Retention | Conservation | Plugin | |
| Erase, anonymise | Effacer, anonymiser | | Privacy actions |
| Export | Exporter | Plugin | « Exporter en CSV » |
| Backup | Sauvegarde | | |
| Audit (log) | Journal d’audit | | Settings → Audit: « Audit » |
| Jobs (queue) | Tâches | | « File des tâches » |
| Tip | Conseil | Spec | Step 7, pass 3 |
| API key | Clé d’API | Spec | Step 7, pass 2 |
| Two-factor | Double authentification | Spec | Step 7, pass 3 |
| Recovery codes | Codes de secours | Spec | Step 7, pass 3 |
| Breached passwords | Mots de passe compromis | | |
| Automatic (language) | Automatique | | Profile → Account |
| Light / dark theme | Thème clair / sombre | | |

## Kept in English

Brand and technical names stay as they are: FixThisPlz, Webhooks, Slack, Discord, Teams, JSON, CSV, API, SMTP, URL, HTTP, `pk_`, `sk_`.
