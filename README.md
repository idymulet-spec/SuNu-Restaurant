# Le Bon Goût

## Démarrage local

Installez Node.js 20 ou plus récent, puis dans PowerShell :

```powershell
npm.cmd install
$bytes = New-Object byte[] 32
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$env:ADMIN_SETUP_TOKEN = [Convert]::ToBase64String($bytes)
$env:ADMIN_SETUP_TOKEN
npm.cmd start
```

Ouvrez ensuite `http://localhost:3000`, choisissez **Connexion équipe → Créer mon compte administrateur**, puis saisissez le code affiché et vos identifiants. Le code doit contenir entre 32 et 256 caractères ; le mot de passe entre 5 et 128 caractères. Un mot de passe de 5 caractères est faible : choisissez-en un plus long et unique. Cette création n’est possible qu’une seule fois, tant qu’aucun compte administrateur n’existe. Le code ne remplace pas votre mot de passe et ne doit jamais être ajouté au dépôt. Dans PowerShell, utilisez `npm.cmd` pour éviter les restrictions d’exécution des scripts.

L’administrateur a accès à tous les espaces et fonctions du site : accueil client, menu, cuisine, salle, tableau de bord et gestion. Les rôles cuisine et service restent limités à leurs espaces respectifs.

Vous pouvez aussi provisionner l’administrateur au démarrage avec `ADMIN_EMAIL` et `ADMIN_PASSWORD` (les deux variables doivent être définies ensemble). Dans ce cas, la création initiale depuis la page de connexion est désactivée.

L’administrateur invite les cuisiniers et serveurs depuis **Gestion → Comptes de l’équipe**, en choisissant leur adresse courriel et leur rôle. Le serveur envoie un code à 6 chiffres par SMTP ; il expire après 10 minutes et cinq tentatives incorrectes au maximum sont autorisées. Le membre saisit son adresse et le code via **Connexion équipe → J’ai reçu un code d’invitation**, puis choisit un mot de passe de 5 à 128 caractères. Le compte est enregistré et activé seulement après vérification ; le code est à usage unique et seul son hachage est conservé.

Configurez SMTP dans l’environnement du serveur pour activer l’envoi : `SMTP_HOST`, `SMTP_PORT` (habituellement `587`, ou `465` avec TLS implicite), `SMTP_FROM`, et, si nécessaire, `SMTP_USER` et `SMTP_PASSWORD` (à définir ensemble). `SMTP_SECURE=true` active TLS implicite ; le port 465 l’active automatiquement. Gardez les identifiants dans les variables secrètes du serveur, jamais dans le dépôt. Sans configuration SMTP valide, l’invitation échoue avec un message explicite et aucun code n’est affiché sur le site.

Des comptes peuvent aussi être provisionnés au démarrage avec `KITCHEN_EMAIL`/`KITCHEN_PASSWORD` ou `SERVICE_EMAIL`/`SERVICE_PASSWORD`.

La base SQLite est créée dans `data/` et exclue de Git. En production, publiez derrière HTTPS, définissez `NODE_ENV=production` et `APP_ORIGIN` avec l’origine HTTPS exacte du site. Utilisez un seul processus serveur pour cette version.

Les tables sont numérotées de 1 à 100, sans terrasse. Les clients peuvent scanner le QR code de leur table pour arriver sur l’accueil, puis entrer dans le menu, consulter les produits et commander sans compte. La table correspondante est présélectionnée depuis le QR code. Après commande, un suivi privé est conservé sur leur appareil et se met à jour automatiquement ; aucun compte client n’est nécessaire. Les espaces cuisine, salle et gestion nécessitent un compte serveur autorisé. Les prix et totaux de commande sont calculés par le serveur.

Les QR codes sont générés par l’application : aucune adresse de table n’est envoyée à un service QR tiers. Leur URL publique doit utiliser HTTPS.

## Déploiement sur Render

Le fichier `render.yaml` configure le service Node.js, son contrôle de santé et un disque persistant pour la base SQLite. Ce disque nécessite une offre Render payante ; vérifiez le coût affiché par Render avant de créer le service. Le service doit rester sur une seule instance pour préserver l’intégrité de SQLite.

1. Poussez ce projet dans un dépôt GitHub privé et connectez-le à Render.
2. Créez un Blueprint Render à partir du dépôt et renseignez `ADMIN_SETUP_TOKEN` avec un code secret aléatoire d’au moins 32 caractères. Ouvrez ensuite le site, sélectionnez **Connexion équipe → Créer mon compte administrateur** et utilisez ce code pour choisir votre adresse courriel et votre mot de passe.
3. Configurez les variables SMTP (`SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM` et, si requis, `SMTP_USER`/`SMTP_PASSWORD`) dans les variables d’environnement Render avant d’envoyer des invitations au personnel.
4. Le site sera d’abord disponible sur son adresse `onrender.com` en HTTPS. Après avoir ajouté et vérifié votre domaine dans Render, configurez le DNS auprès de son fournisseur. Vous devez avoir accès à cette gestion DNS.
5. Une fois le domaine actif, définissez `APP_ORIGIN` sur son origine HTTPS exacte, par exemple `https://votre-domaine.sn`.

Les comptes cuisine et service sont facultatifs : configurez respectivement `KITCHEN_EMAIL`/`KITCHEN_PASSWORD` et `SERVICE_EMAIL`/`SERVICE_PASSWORD` dans les variables d’environnement Render.
