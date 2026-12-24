# Le Bon Goût

## Démarrage local

Installez Node.js 22 ou plus récent. Pour une nouvelle base de données, définissez `ADMIN_EMAIL` et `ADMIN_PASSWORD` dans votre fichier `.env` privé, ignoré par Git, puis dans PowerShell:

```powershell
npm.cmd install
npm.cmd start
```

<<<<<<< HEAD
Au premier démarrage, ouvrez **Connexion équipe → Créer le compte administrateur**. L’adresse et le mot de passe saisis doivent correspondre à `ADMIN_EMAIL` et `ADMIN_PASSWORD` configurés dans l’environnement privé du serveur. Cette inscription est possible une seule fois ; l’administrateur ne peut pas être créé publiquement avec d’autres identifiants. Si une base contient déjà un administrateur, son mot de passe n’est pas remplacé et l’inscription est désactivée. Dans PowerShell, utilisez `npm.cmd` pour éviter les restrictions d’exécution des scripts.
=======
Au premier démarrage, le serveur crée le compte administrateur à partir de ces variables privées. La création d’un compte administrateur depuis l’interface publique est désactivée. Si une base contient déjà un administrateur, son mot de passe n’est pas remplacé ; lorsqu’`ADMIN_EMAIL` est renseigné, il doit correspondre à l’adresse déjà enregistrée. Dans PowerShell, utilisez `npm.cmd` pour éviter les restrictions d’exécution des scripts.
>>>>>>> 4bfa1f2b70b3e9872dc5f64817584d09f119f8e9

L’administrateur a accès à tous les espaces et fonctions du site : accueil client, menu, cuisine, salle, tableau de bord et gestion. La cuisine voit les commandes nouvelles et en préparation, puis les marque prêtes. Le service ne voit que les commandes prêtes à servir et les marque servies. Chaque rôle est limité à son espace et aux transitions de commande qui lui sont autorisées.

Un employé peut demander un compte depuis **Connexion équipe → S’inscrire dans l’équipe**, avec son e-mail et son mot de passe, sans code de confirmation. L’inscription ne donne aucun accès immédiat : un administrateur doit approuver la demande et attribuer le rôle cuisine ou service depuis **Gestion → Inscriptions en attente**. Les espaces internes et leurs API restent protégés par une session et les rôles autorisés. L’administrateur peut aussi créer directement les comptes d’équipe depuis **Gestion → Comptes de l’équipe**.

<<<<<<< HEAD
GitHub Pages ne peut pas exécuter le serveur Node.js. Le menu de secours peut s’y afficher, mais la connexion et les commandes ne fonctionneront pas tant que le backend n’est pas déployé. Pour que « Envoyer en cuisine » fonctionne, servez la page et son API depuis le même déploiement Node.js (Render ou Docker), puis faites pointer les QR codes et le domaine client vers ce site, pas vers la page statique GitHub Pages.
=======
GitHub Pages ne peut pas exécuter le serveur Node.js. Le menu de secours peut s’y afficher, mais la connexion et les commandes ne fonctionneront pas tant que le backend n’est pas déployé.
>>>>>>> 4bfa1f2b70b3e9872dc5f64817584d09f119f8e9

Des comptes peuvent aussi être provisionnés au démarrage avec `KITCHEN_EMAIL`/`KITCHEN_PASSWORD` ou `SERVICE_EMAIL`/`SERVICE_PASSWORD`.

La base SQLite est créée dans `data/` et exclue de Git. En production, publiez derrière HTTPS, définissez `NODE_ENV=production` et `APP_ORIGIN` avec l’origine HTTPS exacte du site. Utilisez un seul processus serveur pour cette version.

Les tables sont numérotées de 1 à 100, sans terrasse. Les clients peuvent scanner le QR code de leur table pour arriver sur l’accueil, puis entrer dans le menu, consulter les produits et commander sans compte. La table correspondante est présélectionnée depuis le QR code. Après commande, un suivi privé est conservé sur leur appareil et se met à jour automatiquement ; aucun compte client n’est nécessaire. Les espaces cuisine, salle et gestion nécessitent un compte serveur autorisé. Les prix et totaux de commande sont calculés par le serveur.

Les QR codes sont générés par l’application : aucune adresse de table n’est envoyée à un service QR tiers. Leur URL publique doit utiliser HTTPS.

## Déploiement avec Docker

Le projet fournit un `Dockerfile` Node.js 22 et un `compose.yaml` pour lancer l’application avec Caddy. Caddy fournit automatiquement HTTPS ; SQLite et les certificats sont conservés dans des volumes Docker. Cette configuration Docker est indépendante du déploiement Render ci-dessous.

1. Sur un serveur Linux avec Docker Engine et le plugin Docker Compose, faites pointer le DNS du domaine vers le serveur et autorisez les ports TCP 80/443 (et UDP 443 pour HTTP/3).
2. Créez un fichier `.env` à la racine du projet, qui ne doit jamais être ajouté à Git :

   ```dotenv
   APP_DOMAIN=restaurant.votre-domaine.sn
   ADMIN_EMAIL=admin@votre-domaine.sn
   ADMIN_PASSWORD=remplacez-par-un-mot-de-passe-fort
   ```

3. Lancez le déploiement :

   ```sh
   docker compose up --build -d
   docker compose ps
   docker compose logs -f app
   ```

4. Ouvrez `https://restaurant.votre-domaine.sn`, puis inscrivez l’administrateur avec les mêmes identifiants privés configurés dans `.env`. Pour déployer une mise à jour, relancez `docker compose up --build -d`. Les données restent dans le volume `restaurant_data` : ne le supprimez pas lors d’une mise à jour et prévoyez des sauvegardes.

L’application n’expose pas directement son port sur Internet ; Caddy termine HTTPS et transmet les requêtes au serveur Node.js. Le premier démarrage nécessite `ADMIN_EMAIL` et `ADMIN_PASSWORD`. Si la base contient déjà un administrateur, son mot de passe n’est pas remplacé. L’hôte doit conserver les volumes Docker entre les redémarrages.

## Déploiement sur Render

Le fichier `render.yaml` configure le service Node.js, son contrôle de santé et un disque persistant pour la base SQLite. Ce disque nécessite une offre Render payante ; vérifiez le coût affiché par Render avant de créer le service. Le service doit rester sur une seule instance pour préserver l’intégrité de SQLite.

1. Poussez ce projet dans un dépôt GitHub privé et connectez-le à Render.
2. Créez un Blueprint Render à partir du dépôt et définissez `ADMIN_EMAIL` et `ADMIN_PASSWORD` comme variables privées du service avant son premier démarrage.
<<<<<<< HEAD
3. Après le démarrage, ouvrez le site et créez l’unique compte administrateur depuis **Connexion équipe** en utilisant exactement les identifiants configurés. Aucun code de vérification ou service SMTP n’est nécessaire.
=======
3. Le serveur crée l’unique administrateur initial au démarrage. Aucun code de vérification ou service SMTP n’est nécessaire.
>>>>>>> 4bfa1f2b70b3e9872dc5f64817584d09f119f8e9
4. Le site sera d’abord disponible sur son adresse `onrender.com` en HTTPS. Après avoir ajouté et vérifié votre domaine dans Render, configurez le DNS auprès de son fournisseur. Vous devez avoir accès à cette gestion DNS.
5. Une fois le domaine actif, définissez `APP_ORIGIN` sur son origine HTTPS exacte, par exemple `https://votre-domaine.sn`.

Les comptes cuisine et service sont facultatifs : configurez respectivement `KITCHEN_EMAIL`/`KITCHEN_PASSWORD` et `SERVICE_EMAIL`/`SERVICE_PASSWORD` dans les variables d’environnement Render.
