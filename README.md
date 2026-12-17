# Le Bon Goût

## Démarrage local

Installez Node.js 22 ou plus récent, configurez le SMTP dans le fichier privé `.env` à la racine du projet (ignoré par Git), puis dans PowerShell :

```powershell
npm.cmd install
npm.cmd start
```

Ouvrez ensuite `http://localhost:3000`, choisissez **Connexion équipe → Créer mon compte administrateur**, saisissez votre adresse e-mail et demandez le code. Celui-ci est envoyé par le serveur SMTP, expire après 10 minutes et autorise cinq tentatives au maximum. Cette création n’est possible qu’une seule fois. Le code ne remplace pas votre mot de passe. Dans PowerShell, utilisez `npm.cmd` pour éviter les restrictions d’exécution des scripts.

L’administrateur a accès à tous les espaces et fonctions du site : accueil client, menu, cuisine, salle, tableau de bord et gestion. Les rôles cuisine et service restent limités à leurs espaces respectifs.

Vous pouvez aussi provisionner l’administrateur au démarrage avec `ADMIN_EMAIL` et `ADMIN_PASSWORD` (les deux variables doivent être définies ensemble). Dans ce cas, la création initiale depuis la page de connexion est désactivée.

Un employé peut demander un compte depuis **Connexion équipe → S’inscrire dans l’équipe**, avec son e-mail et son mot de passe, sans code de confirmation. L’inscription ne donne aucun accès immédiat : un administrateur doit approuver la demande et attribuer le rôle cuisine ou service depuis **Gestion → Inscriptions en attente**. Les espaces internes et leurs API restent protégés par une session et les rôles autorisés. L’administrateur peut aussi créer directement les comptes d’équipe depuis **Gestion → Comptes de l’équipe**. L’envoi SMTP est utilisé uniquement pour la configuration initiale de l’administrateur.

Configurez SMTP dans `.env` localement ou dans les variables privées de l’hébergeur : `SMTP_HOST`, `SMTP_PORT` (Brevo utilise généralement `smtp-relay.brevo.com:587`), `SMTP_USER`, `SMTP_PASSWORD` et `SMTP_FROM`. `SMTP_FROM` doit être une adresse d’expéditeur vérifiée chez le fournisseur. `SMTP_USER` et `SMTP_PASSWORD` sont requis ensemble. Le port 465 active TLS implicite automatiquement ; `SMTP_SECURE=true` permet aussi de l’activer explicitement. Ne mettez jamais les identifiants dans le dépôt.

GitHub Pages ne peut pas exécuter le serveur Node.js. Le menu de secours peut s’y afficher, mais la connexion, les commandes et l’envoi d’e-mails ne fonctionneront pas tant que le backend n’est pas déployé. Un test local accepté par Brevo ne prouve pas que le site GitHub Pages dispose d’un backend.

Des comptes peuvent aussi être provisionnés au démarrage avec `KITCHEN_EMAIL`/`KITCHEN_PASSWORD` ou `SERVICE_EMAIL`/`SERVICE_PASSWORD`.

La base SQLite est créée dans `data/` et exclue de Git. En production, publiez derrière HTTPS, définissez `NODE_ENV=production` et `APP_ORIGIN` avec l’origine HTTPS exacte du site. Utilisez un seul processus serveur pour cette version.

Les tables sont numérotées de 1 à 100, sans terrasse. Les clients peuvent scanner le QR code de leur table pour arriver sur l’accueil, puis entrer dans le menu, consulter les produits et commander sans compte. La table correspondante est présélectionnée depuis le QR code. Après commande, un suivi privé est conservé sur leur appareil et se met à jour automatiquement ; aucun compte client n’est nécessaire. Les espaces cuisine, salle et gestion nécessitent un compte serveur autorisé. Les prix et totaux de commande sont calculés par le serveur.

Les QR codes sont générés par l’application : aucune adresse de table n’est envoyée à un service QR tiers. Leur URL publique doit utiliser HTTPS.

## Déploiement sur Render

Le fichier `render.yaml` configure le service Node.js, son contrôle de santé et un disque persistant pour la base SQLite. Ce disque nécessite une offre Render payante ; vérifiez le coût affiché par Render avant de créer le service. Le service doit rester sur une seule instance pour préserver l’intégrité de SQLite.

1. Poussez ce projet dans un dépôt GitHub privé et connectez-le à Render.
2. Créez un Blueprint Render à partir du dépôt. Définissez `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` et une adresse `SMTP_FROM` vérifiée dans les variables privées du service.
3. Après le déploiement, créez le premier administrateur par **Connexion équipe → Créer mon compte administrateur**. Vous pouvez aussi définir `ADMIN_EMAIL` et `ADMIN_PASSWORD` comme variables privées pour le provisionner au démarrage ; si ces variables sont définies, le parcours par code e-mail est désactivé.
4. Le site sera d’abord disponible sur son adresse `onrender.com` en HTTPS. Après avoir ajouté et vérifié votre domaine dans Render, configurez le DNS auprès de son fournisseur. Vous devez avoir accès à cette gestion DNS.
5. Une fois le domaine actif, définissez `APP_ORIGIN` sur son origine HTTPS exacte, par exemple `https://votre-domaine.sn`.

Les comptes cuisine et service sont facultatifs : configurez respectivement `KITCHEN_EMAIL`/`KITCHEN_PASSWORD` et `SERVICE_EMAIL`/`SERVICE_PASSWORD` dans les variables d’environnement Render.
