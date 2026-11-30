/**
 * Présentations Google Slides pour les conseils de classe (menu APE > Générer les présentations).
 *
 * Produit, dans un nouveau dossier à côté du classeur :
 *   - « Synthèse collège » : vue globale puis comparaison des classes (sans commentaires) ;
 *   - une présentation par classe ayant des réponses : fiche, détail, commentaires des parents.
 *
 * Les diapositives sont décrites par des requêtes de l'API Slides (service avancé « Slides »),
 * envoyées par lots : beaucoup plus rapide que SlidesApp forme par forme. Tout ce qui précède
 * l'envoi est pur (calculs, mise en page) et testé dans tests/presentations.test.js.
 */

var PRES = {
  L: 720, H: 405,                       // diapositive 16:9, en points
  MARGE: 36,
  LOGO_URL: 'https://arliack.github.io/ape-conseil-classe/logo-ape.png',
  TITRE: 'Oswald', TEXTE: 'Quicksand',
  C: {
    teal: '#0C92AB', tealDeep: '#086A7E', sun: '#FEBD59', leaf: '#7ED956', ink: '#000000',
    muted: '#4A5560', soft: '#EEF6F8', blanc: '#FFFFFF', trait: '#D5DCE0', gris: '#E6E9EC',
    orange: '#E8743B'
  },
  // Très bien, Bien, Moyen, Pas bien
  ECHELLE_FOND: ['#086A7E', '#8CCFDC', '#FEBD59', '#E8743B'],
  ECHELLE_TEXTE: ['#FFFFFF', '#000000', '#000000', '#000000'],
  PEU_DE_REPONSES: 3,                   // en dessous : grisé, « à interpréter avec prudence »
  LIGNES_ECHELLE_PAR_DIAPO: 8,
  REQUETES_PAR_LOT: 400
};

/**
 * Proposition de départ pour la colonne « À surveiller » (questionnaire 2026-2027) : écrite dans
 * l'onglet Questions si cette colonne est entièrement vide, puis modifiable librement.
 * Choix : sécurité et harcèlement d'abord, puis charge (fatigue, devoirs, cartable) et suivi.
 */
var SURVEILLER_PROPOSES = {
  l_eleve_a_t_il_connaissance_ou_fait_il_l: 'oui',             // moqueries, harcèlement
  l_eleve_sait_il_a_quel_adulte_de_l_etabl: 'non ; ne sait pas',
  l_eleve_se_sent_il_en_securite_aux_abord: 'non',
  aed: 'Pas bien',                                            // sécurité au sein du collège
  temps_meridien: 'élevé',                                    // fatigue en fin de journée
  devoirs_soir: 'plus de 2 h',
  le_poids_du_cartable_au_quotidien: 'Très lourd',
  casier: 'compliqué'                                         // rattrapage des cours après une absence
};

function preremplirSurveiller_(sh) {
  var v = sh.getDataRange().getValues();
  var entetes = v[0].map(function (h) { return String(h).trim(); });
  var cId = entetes.indexOf('Identifiant');
  var cS = entetes.indexOf('À surveiller');
  if (cId === -1 || cS === -1 || v.length < 2) return;
  var lignes = v.slice(1);
  if (lignes.some(function (l) { return String(l[cS]).trim(); })) return;
  var colonne = lignes.map(function (l) { return [SURVEILLER_PROPOSES[String(l[cId]).trim()] || '']; });
  if (colonne.some(function (c) { return c[0]; })) sh.getRange(2, cS + 1, colonne.length, 1).setValues(colonne);
}

/**
 * La colonne « À surveiller » est lue dans l'onglet au moment de la génération : pas besoin de
 * republier les questions pour la changer. Elle remplace ce qui a été publié. Fonction pure.
 */
function appliquerSurveiller_(data, parId) {
  data.questionnaires[CLE].questions.forEach(function (qu) {
    if (!Object.prototype.hasOwnProperty.call(parId, qu.id) || qu.type === 'texte') return;
    var options = optionsDe_(qu, data);
    var valeurs = parId[qu.id].map(function (v) {
      return options.filter(function (o) { return o.toLowerCase() === v.toLowerCase(); })[0];
    }).filter(Boolean);
    if (valeurs.length) qu.surveiller = valeurs;
    else delete qu.surveiller;
  });
  return data;
}

function surveillerDepuisOnglet_(ss) {
  var sh = ss.getSheetByName(ONGLETS.QUESTIONS);
  var parId = {};
  if (!sh) return parId;
  lireLignesQuestions_(sh).lignes.forEach(function (l) {
    var id = String(l[COL.ID] || '').trim();
    if (id) parId[id] = decouper_(l[COL.SURVEILLER]);
  });
  return parId;
}

/* ========================================================================== */
/* Points d'entrée (menu)                                                      */
/* ========================================================================== */

function genererSyntheseCollege() {
  genererPresentations(true);
}

function genererPresentations(seulementCollege) {
  seulementCollege = seulementCollege === true;
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var data = lireQuestionnairePublie_();
  if (!data) throw new Error('Questions pas encore publiées : APE > Publier les questions.');
  appliquerSurveiller_(data, surveillerDepuisOnglet_(ss));
  var lignes = lireReponses_(ss.getSheetByName(ONGLETS.REPONSES));
  if (!lignes.length) throw new Error('Aucune réponse dans ' + ONGLETS.REPONSES + '.');

  var tz = ss.getSpreadsheetTimeZone();
  var contexte = {
    date: Utilities.formatDate(new Date(), tz, 'dd/MM/yyyy'),
    effectifs: lireConfig_(ss).effectifs,
    seulementCollege: seulementCollege
  };
  var plan = preparerPresentations_(data, lignes, contexte);

  var parent = DriveApp.getFileById(ss.getId()).getParents();
  var nomDossier = (seulementCollege ? 'Synthèse collège – ' : 'Présentations conseils de classe – ') + Utilities.formatDate(new Date(), tz, "dd-MM-yyyy HH'h'mm");
  var dossier = (parent.hasNext() ? parent.next() : DriveApp.getRootFolder()).createFolder(nomDossier);

  plan.forEach(function (p, i) {
    ss.toast((i + 1) + ' / ' + plan.length + ' : ' + p.titre, 'Génération des présentations', 30);
    var pres = Slides.Presentations.create({
      title: p.titre,
      pageSize: { width: { magnitude: PRES.L, unit: 'PT' }, height: { magnitude: PRES.H, unit: 'PT' } }
    });
    var requetes = p.requetes.concat([{ deleteObject: { objectId: pres.slides[0].objectId } }]);
    for (var k = 0; k < requetes.length; k += PRES.REQUETES_PAR_LOT) {
      Slides.Presentations.batchUpdate({ requests: requetes.slice(k, k + PRES.REQUETES_PAR_LOT) }, pres.presentationId);
    }
    DriveApp.getFileById(pres.presentationId).moveTo(dossier);
  });

  ecrireParam_(ss, 'Dernières présentations (automatique)', dossier.getUrl());
  var html = HtmlService.createHtmlOutput(
    '<p style="font-family:Arial;font-size:14px">' + (plan.length > 1 ? plan.length + ' présentations créées.' : 'Synthèse collège créée.') + '</p>' +
    '<p style="font-family:Arial;font-size:14px"><a href="' + dossier.getUrl() + '" target="_blank">Ouvrir le dossier « ' +
    nomDossier + ' »</a></p>' +
    '<p style="font-family:Arial;font-size:12px;color:#4a5560">Relisez les commentaires des parents avant de diffuser les présentations par classe.</p>'
  ).setWidth(420).setHeight(170);
  SpreadsheetApp.getUi().showModalDialog(html, 'Présentations prêtes');
}

/* ========================================================================== */
/* Calculs (purs)                                                              */
/* ========================================================================== */

/** Statistiques de chaque question (hors classe et nom) sur un ensemble de réponses. */
function statsQuestions_(data, q, lignes) {
  var echelle = data.echelle4;
  return q.questions.filter(function (qu) { return qu.id !== 'classe' && !qu.nominatif; }).map(function (qu) {
    var theme = q.themes.filter(function (t) { return t.id === qu.theme; })[0];
    var s = { id: qu.id, libelle: qu.libelle, theme: theme ? theme.titre : '', type: qu.type, n: 0 };
    var valeursDe = function (l) {
      var v = l[qu.id];
      if (estVide_(v)) return [];
      return qu.type === 'choix_multiple'
        ? String(v).split(SEPARATEUR_MULTIPLE).map(function (x) { return x.trim(); }).filter(Boolean)
        : [String(v).trim()];
    };

    if (qu.type === 'echelle4') {
      s.eff = echelle.map(function () { return 0; });
      lignes.forEach(function (l) {
        var k = echelle.indexOf(valeursDe(l)[0]);
        if (k !== -1) { s.eff[k]++; s.n++; }
      });
      s.fav = s.n ? (s.eff[0] + s.eff[1]) / s.n : null;
      s.defav = s.n ? (s.eff[2] + s.eff[3]) / s.n : null;
    } else if (qu.type === 'choix_unique' || qu.type === 'choix_multiple') {
      s.options = optionsDe_(qu, data).slice();
      var compte = {};
      lignes.forEach(function (l) {
        var vals = valeursDe(l);
        if (vals.length) s.n++;
        vals.forEach(function (v) {
          if (s.options.indexOf(v) === -1) s.options.push(v);   // réponse d'une ancienne version
          compte[v] = (compte[v] || 0) + 1;
        });
      });
      s.compte = s.options.map(function (o) { return compte[o] || 0; });
    }

    if (qu.surveiller && qu.surveiller.length) {
      s.surveiller = qu.surveiller;
      s.nSurveiller = lignes.filter(function (l) { return croise_(valeursDe(l), qu.surveiller); }).length;
    }

    s.commentaires = [];
    lignes.forEach(function (l) {
      if (qu.type === 'texte' && !estVide_(l[qu.id])) s.commentaires.push(String(l[qu.id]).trim());
      var p = l[qu.id + SUFFIXE_PRECISION];
      if (qu.type !== 'texte' && !estVide_(p) && valeursDe(l).length) s.commentaires.push('(' + valeursDe(l).join(', ') + ') ' + String(p).trim());
    });
    // Ordre alphabétique : l'ordre d'arrivée ne permet pas de recouper les réponses d'une même famille.
    s.commentaires.sort(function (x, y) { return x.localeCompare(y, 'fr'); });
    return s;
  });
}

/** Thèmes ayant des questions à échelle : répartition cumulée et part favorable. */
function statsThemes_(data, stats) {
  var themes = [];
  stats.forEach(function (s) {
    if (s.type !== 'echelle4') return;
    var t = themes.filter(function (x) { return x.titre === s.theme; })[0];
    if (!t) {
      t = { titre: s.theme, eff: data.echelle4.map(function () { return 0; }), n: 0 };
      themes.push(t);
    }
    s.eff.forEach(function (x, k) { t.eff[k] += x; });
    t.n += s.n;
  });
  themes.forEach(function (t) { t.fav = t.n ? (t.eff[0] + t.eff[1]) / t.n : null; });
  return themes;
}

/** Plan complet : une entrée { titre, requetes } par présentation (collège puis classes). */
function preparerPresentations_(data, lignes, contexte) {
  var q = data.questionnaires[CLE];
  var parClasse = {};
  var classes = data.listes.classes.slice();
  lignes.forEach(function (l) {
    var c = String(l.classe || '').trim();
    if (!c) return;
    if (classes.indexOf(c) === -1) classes.push(c);
    (parClasse[c] = parClasse[c] || []).push(l);
  });
  var college = statsQuestions_(data, q, lignes);
  var resClasses = classes.map(function (c) {
    var ls = parClasse[c] || [];
    var stats = statsQuestions_(data, q, ls);
    return { classe: c, n: ls.length, effectif: (contexte.effectifs || {})[c], stats: stats, themes: statsThemes_(data, stats) };
  });
  var versions = {};
  lignes.forEach(function (l) {
    var v = l.version instanceof Date ? l.version.toISOString().slice(0, 16).replace('T', ' ') : String(l.version || '?');
    versions[v] = (versions[v] || 0) + 1;
  });

  var base = {
    data: data, q: q, date: contexte.date, total: lignes.length, college: college,
    themesCollege: statsThemes_(data, college), classes: resClasses, versions: versions
  };
  var plan = [{ titre: 'Synthèse collège – conseils de classe ' + contexte.date, requetes: presentationCollege_(base) }];
  resClasses.forEach(function (r, i) {
    if (!r.n || contexte.seulementCollege) return;
    plan.push({ titre: 'Synthèse ' + r.classe + ' – conseil de classe ' + contexte.date, requetes: presentationClasse_(base, r, 'c' + i) });
  });
  return plan;
}

/* ========================================================================== */
/* Contenu des présentations                                                   */
/* ========================================================================== */

function presentationCollege_(b) {
  var d = new Deck_('g');
  var avecReponses = b.classes.filter(function (r) { return r.n; });

  // 1. Couverture
  couverture_(d, 'Conseils de classe', 'Synthèse du collège · questionnaire parents',
    b.total + ' réponses · ' + avecReponses.length + ' classes · ' + b.date);

  // 2. Participation
  var s = d.diapo('Participation', 'Nombre de réponses par classe');
  var maxN = Math.max.apply(null, b.classes.map(function (r) { return r.n; }).concat([1]));
  var y = 78;
  var hLigne = Math.min(18, 280 / Math.max(b.classes.length, 1));
  b.classes.forEach(function (r) {
    d.texte(s, PRES.MARGE, y, 60, hLigne, r.classe, { taille: 10, gras: true });
    var w = 300 * r.n / maxN;
    if (r.n) d.rect(s, 100, y + 3, w, hLigne - 6, PRES.C.teal);
    var detail = r.n + (r.effectif ? ' (' + pct_(r.n / r.effectif) + ' de la classe)' : '');
    d.texte(s, 104 + w, y, 160, hLigne, detail, { taille: 9, couleur: PRES.C.muted });
    y += hLigne;
  });
  var niveaux = {};
  b.classes.forEach(function (r) { var n = niveauDe_(r.classe); niveaux[n] = (niveaux[n] || 0) + r.n; });
  d.rect(s, 470, 78, 214, 280, PRES.C.soft);
  d.texte(s, 486, 88, 190, 50, [{ t: String(b.total), taille: 36, police: PRES.TITRE, gras: true }, { t: '  réponses', taille: 12 }]);
  var yN = 150;
  Object.keys(niveaux).forEach(function (n) {
    d.texte(s, 486, yN, 190, 22, [{ t: n + ' : ', gras: true }, { t: niveaux[n] + ' réponse(s)' }], { taille: 12 });
    yN += 24;
  });
  if (!avecReponses.some(function (r) { return r.effectif; })) {
    d.texte(s, 486, 300, 190, 50, 'Taux de réponse : indiquez les effectifs dans l\'onglet Config (colonne F).', { taille: 8, couleur: PRES.C.muted });
  }

  // 3. Baromètre par thème
  s = d.diapo('Baromètre par thème', 'Toutes les réponses aux questions à échelle, regroupées par thème');
  barresEchelle_(d, s, b.themesCollege.map(function (t) {
    return { libelle: t.titre, eff: t.eff, n: t.n, note: pct_(t.fav) + ' favorable' };
  }), 82, { hauteur: 30 });
  legendeEchelle_(d, s, b.data);

  // 4. Détail des questions à échelle
  diaposEchelle_(d, b.college, null, 'Détail des questions', b.data);

  // 5. Points forts / vigilance
  pointsForts_(d, b.college, 5, 'Points forts et points de vigilance', 'Part de « Très bien » + « Bien » (forts) et de « Moyen » + « Pas bien » (vigilance)');

  // 6. Réponses à surveiller
  var surv = b.college.filter(function (x) { return x.surveiller; });
  if (surv.length) {
    s = d.diapo('Réponses à surveiller', 'Réponses signalées dans la colonne « À surveiller » de l\'onglet Questions');
    var yS = 80;
    surv.slice(0, 9).forEach(function (x) {
      d.texte(s, PRES.MARGE, yS, 420, 30, [{ t: x.libelle, gras: true }, { t: '\n« ' + x.surveiller.join(' », « ') + ' »', couleur: PRES.C.muted, taille: 9 }], { taille: 10 });
      d.texte(s, 470, yS, 214, 30, x.nSurveiller + ' famille(s) sur ' + x.n + (x.n ? ' (' + pct_(x.nSurveiller / x.n) + ')' : ''),
        { taille: 11, gras: x.nSurveiller > 0, couleur: x.nSurveiller ? PRES.C.ink : PRES.C.muted, align: 'END' });
      yS += 32;
    });
  }

  // 7. Questions à choix
  diaposChoix_(d, b.college, null, 'Questions à choix');

  // 8. Vue par classe : tableau de bord
  intercalaire_(d, 'Vue par classe', 'Comparaison des ' + avecReponses.length + ' classes ayant répondu');
  tableauDeBord_(d, b);

  // 9. Réponses à surveiller par classe
  if (surv.length) tableauSurveiller_(d, b, surv);

  // 10. Méthode
  s = d.diapo('Lire cette synthèse', '');
  var versions = Object.keys(b.versions).map(function (v) { return v + ' : ' + b.versions[v]; }).join(' · ');
  d.liste(s, PRES.MARGE, 78, PRES.L - 2 * PRES.MARGE, 280, [
    'Questionnaire en ligne rempli par les parents, une réponse par enfant. Les noms ne figurent jamais dans les présentations.',
    '« Favorable » = part de « Très bien » + « Bien » parmi les parents ayant répondu à la question.',
    'Classes de moins de ' + PRES.PEU_DE_REPONSES + ' réponses : grisées, à interpréter avec prudence.',
    'Les commentaires des parents figurent seulement dans les présentations par classe. Ils sont à relire avant toute diffusion.',
    'Réponses par version du questionnaire : ' + versions + '.',
    'Document généré le ' + b.date + ' depuis le classeur « Conseil de classe – réponses » (menu APE > Générer les présentations).'
  ], { taille: 12 });

  return d.requetes();
}

function presentationClasse_(b, r, prefixe) {
  var d = new Deck_(prefixe);
  couverture_(d, r.classe, 'Synthèse du questionnaire parents · conseil de classe',
    r.n + ' réponse(s)' + (r.effectif ? ' sur ' + r.effectif + ' élèves (' + pct_(r.n / r.effectif) + ')' : '') + ' · ' + b.date,
    'Document de travail pour les délégués : les commentaires des parents sont à relire avant toute diffusion.');

  // Fiche classe
  var s = d.diapo('L\'essentiel en ' + r.classe, r.n + ' réponse(s)');
  if (r.n < PRES.PEU_DE_REPONSES) {
    d.rect(s, PRES.MARGE, 70, PRES.L - 2 * PRES.MARGE, 22, PRES.C.sun);
    d.texte(s, PRES.MARGE + 8, 70, PRES.L - 2 * PRES.MARGE - 16, 22, 'Peu de réponses : les pourcentages sont à interpréter avec prudence.', { taille: 10, gras: true, valign: 'MIDDLE' });
  }
  var echelles = r.stats.filter(function (x) { return x.type === 'echelle4' && x.n; });
  var forts = echelles.slice().sort(function (a, c) { return c.fav - a.fav || c.n - a.n; }).slice(0, 3);
  var vigilance = echelles.filter(function (x) { return x.defav > 0; }).sort(function (a, c) { return c.defav - a.defav || c.n - a.n; }).slice(0, 3);
  var y0 = 100;
  colonnePoints_(d, s, PRES.MARGE, y0, 312, 'Points forts', PRES.C.leaf, forts.map(function (x) { return x.libelle + ' : ' + pct_(x.fav) + ' favorable'; }));
  colonnePoints_(d, s, 372, y0, 312, 'Points de vigilance', PRES.C.orange, vigilance.map(function (x) { return x.libelle + ' : ' + pct_(x.defav) + ' Moyen / Pas bien'; }));
  var ecarts = echelles.map(function (x) {
    var c = b.college.filter(function (y) { return y.id === x.id; })[0];
    return { libelle: x.libelle, ecart: c && c.fav !== null ? x.fav - c.fav : 0 };
  }).filter(function (x) { return Math.abs(x.ecart) >= 0.1; }).sort(function (a, c) { return a.ecart - c.ecart; });
  var lignesEcarts = ecarts.filter(function (x) { return x.ecart < 0; }).slice(0, 3)
    .concat(ecarts.filter(function (x) { return x.ecart > 0; }).reverse().slice(0, 2))
    .map(function (x) { return x.libelle + ' : ' + (x.ecart > 0 ? '+' : '−') + Math.round(Math.abs(x.ecart) * 100) + ' points'; });
  d.texte(s, PRES.MARGE, 262, PRES.L - 2 * PRES.MARGE, 20, 'Écarts avec le collège (part favorable, 10 points ou plus)', { taille: 11, gras: true, police: PRES.TITRE });
  d.liste(s, PRES.MARGE, 284, PRES.L - 2 * PRES.MARGE, 80, lignesEcarts.length ? lignesEcarts : ['Aucun écart de 10 points ou plus avec le collège.'], { taille: 10 });

  // Détail, avec le repère collège
  diaposEchelle_(d, r.stats, b.college, 'Détail des questions', b.data);

  // Réponses à surveiller
  var surv = r.stats.filter(function (x) { return x.surveiller && x.n; });
  if (surv.length) {
    s = d.diapo('Réponses à surveiller', 'Nombre de familles de la classe ayant donné ces réponses');
    var yS = 80;
    surv.slice(0, 9).forEach(function (x) {
      d.texte(s, PRES.MARGE, yS, 470, 30, [{ t: x.libelle, gras: true }, { t: '\n« ' + x.surveiller.join(' », « ') + ' »', couleur: PRES.C.muted, taille: 9 }], { taille: 10 });
      d.texte(s, 520, yS, 164, 30, x.nSurveiller + ' sur ' + x.n, { taille: 12, gras: x.nSurveiller > 0, couleur: x.nSurveiller ? PRES.C.ink : PRES.C.muted, align: 'END' });
      yS += 32;
    });
  }

  // Questions à choix, avec le pourcentage du collège
  diaposChoix_(d, r.stats, b.college, 'Questions à choix');

  // Commentaires
  var blocs = [];
  r.stats.forEach(function (x) {
    if (x.commentaires.length) blocs.push({ titre: x.theme + ' · ' + x.libelle, textes: x.commentaires });
  });
  if (blocs.length) diaposCommentaires_(d, blocs);

  return d.requetes();
}

/* ---------- Blocs de mise en page ---------- */

function couverture_(d, titre, sousTitre, ligne, avertissement) {
  var s = d.diapo(null, null, { sansBandeau: true });
  d.rect(s, 0, 0, 0.18 * PRES.L, 8, PRES.C.sun);
  d.rect(s, 0.18 * PRES.L, 0, 0.70 * PRES.L, 8, PRES.C.teal);
  d.rect(s, 0.88 * PRES.L, 0, 0.12 * PRES.L, 8, PRES.C.leaf);
  d.image(s, PRES.LOGO_URL, PRES.MARGE, 34, 170, 120);
  d.rect(s, 600, -30, 26, 190, PRES.C.sun, { rotation: 22 });
  d.rect(s, 650, 120, 30, 30, PRES.C.leaf);
  d.texte(s, PRES.MARGE, 180, 620, 70, titre, { police: PRES.TITRE, taille: 44, gras: true });
  d.texte(s, PRES.MARGE, 250, 620, 26, sousTitre, { taille: 16, couleur: PRES.C.tealDeep, gras: true });
  d.texte(s, PRES.MARGE, 280, 620, 22, ligne, { taille: 12, couleur: PRES.C.muted });
  if (avertissement) {
    d.rect(s, PRES.MARGE, 330, PRES.L - 2 * PRES.MARGE, 34, PRES.C.soft);
    d.texte(s, PRES.MARGE + 10, 330, PRES.L - 2 * PRES.MARGE - 20, 34, avertissement, { taille: 10, valign: 'MIDDLE' });
  }
}

function intercalaire_(d, titre, sousTitre) {
  var s = d.diapo(null, null, { sansBandeau: true });
  d.rect(s, 0, 0, PRES.L, PRES.H, PRES.C.soft);
  d.rect(s, 560, -40, 30, 230, PRES.C.sun, { rotation: 22 });
  d.rect(s, 640, 150, 30, 30, PRES.C.leaf);
  d.texte(s, PRES.MARGE, 150, 520, 60, titre, { police: PRES.TITRE, taille: 40, gras: true });
  d.texte(s, PRES.MARGE, 210, 520, 26, sousTitre, { taille: 14, couleur: PRES.C.tealDeep, gras: true });
}

/** Lignes de barres empilées sur l'échelle à 4 niveaux. ref (facultatif) : part favorable du collège. */
function barresEchelle_(d, s, lignes, y, opts) {
  opts = opts || {};
  var h = opts.hauteur || 30;
  var xBarre = 300, wBarre = 300;
  lignes.forEach(function (l) {
    d.texte(s, PRES.MARGE, y, xBarre - PRES.MARGE - 8, h, l.libelle, { taille: 9, valign: 'MIDDLE' });
    if (!l.n) {
      d.texte(s, xBarre, y, wBarre, h, 'pas de réponse', { taille: 9, couleur: PRES.C.muted, valign: 'MIDDLE' });
    } else {
      var x = xBarre;
      l.eff.forEach(function (e, k) {
        if (!e) return;
        var w = wBarre * e / l.n;
        d.rect(s, x, y + 5, w, h - 10, PRES.ECHELLE_FOND[k]);
        if (w >= 22) d.texte(s, x, y + 5, w, h - 10, pct_(e / l.n), { taille: 8, couleur: PRES.ECHELLE_TEXTE[k], align: 'CENTER', valign: 'MIDDLE' });
        x += w;
      });
      if (l.ref !== null && l.ref !== undefined) {
        d.rect(s, xBarre + wBarre * l.ref - 1, y + 1, 2, h - 2, PRES.C.ink);
      }
    }
    d.texte(s, xBarre + wBarre + 6, y, PRES.L - PRES.MARGE - xBarre - wBarre - 6, h,
      l.note || ('n = ' + l.n), { taille: 8, couleur: PRES.C.muted, valign: 'MIDDLE' });
    y += h;
  });
  return y;
}

function legendeEchelle_(d, s, data, avecRepere) {
  var x = PRES.MARGE;
  var y = PRES.H - 46;
  data.echelle4.forEach(function (e, k) {
    d.rect(s, x, y + 4, 10, 10, PRES.ECHELLE_FOND[k]);
    d.texte(s, x + 12, y, 70, 18, e, { taille: 8 });
    x += 80;
  });
  if (avecRepere) {
    d.rect(s, x + 6, y + 1, 2, 16, PRES.C.ink);
    d.texte(s, x + 12, y, 220, 18, 'part favorable du collège', { taille: 8 });
  }
}

function diaposEchelle_(d, stats, college, titre, data) {
  var lignes = stats.filter(function (x) { return x.type === 'echelle4' && x.n; }).map(function (x) {
    var c = college ? college.filter(function (y) { return y.id === x.id; })[0] : null;
    return { libelle: x.libelle, theme: x.theme, eff: x.eff, n: x.n, ref: c ? c.fav : null };
  });
  var pages = Math.ceil(lignes.length / PRES.LIGNES_ECHELLE_PAR_DIAPO);
  for (var p = 0; p < pages; p++) {
    var morceau = lignes.slice(p * PRES.LIGNES_ECHELLE_PAR_DIAPO, (p + 1) * PRES.LIGNES_ECHELLE_PAR_DIAPO);
    var themes = [];
    morceau.forEach(function (l) { if (themes.indexOf(l.theme) === -1) themes.push(l.theme); });
    var s = d.diapo(titre + (pages > 1 ? ' (' + (p + 1) + '/' + pages + ')' : ''), themes.join(' · '));
    barresEchelle_(d, s, morceau, 76, { hauteur: 32 });
    legendeEchelle_(d, s, data, !!college);
  }
}

function pointsForts_(d, stats, nb, titre, sousTitre) {
  var echelles = stats.filter(function (x) { return x.type === 'echelle4' && x.n; });
  var forts = echelles.slice().sort(function (a, c) { return c.fav - a.fav; }).slice(0, nb);
  var vig = echelles.filter(function (x) { return x.defav > 0; }).sort(function (a, c) { return c.defav - a.defav; }).slice(0, nb);
  var s = d.diapo(titre, sousTitre);
  colonnePoints_(d, s, PRES.MARGE, 80, 312, 'Points forts', PRES.C.leaf, forts.map(function (x) { return x.libelle + ' : ' + pct_(x.fav); }));
  colonnePoints_(d, s, 372, 80, 312, 'Points de vigilance', PRES.C.orange, vig.map(function (x) { return x.libelle + ' : ' + pct_(x.defav); }));
}

function colonnePoints_(d, s, x, y, w, titre, couleur, lignes) {
  d.rect(s, x, y, 6, 26, couleur);
  d.texte(s, x + 12, y, w - 12, 26, titre, { police: PRES.TITRE, taille: 16, gras: true, valign: 'MIDDLE' });
  d.liste(s, x, y + 32, w, 140, lignes.length ? lignes : ['—'], { taille: 11 });
}

/** Questions à choix, deux par diapositive. college : pour afficher le % du collège à côté. */
function diaposChoix_(d, stats, college, titre) {
  var choix = stats.filter(function (x) { return x.options && x.n; });
  for (var i = 0; i < choix.length; i += 2) {
    var s = d.diapo(titre, college ? 'Classe (barres) et collège (en gris)' : 'Part des parents ayant répondu à la question');
    [choix[i], choix[i + 1]].forEach(function (x, k) {
      if (!x) return;
      var c = college ? college.filter(function (y) { return y.id === x.id; })[0] : null;
      var x0 = PRES.MARGE + k * 330;
      d.texte(s, x0, 76, 310, 34, x.libelle + (x.type === 'choix_multiple' ? ' (plusieurs réponses possibles)' : ''), { taille: 10, gras: true });
      var y = 114;
      var hl = Math.min(26, 240 / Math.max(x.options.length, 1));
      x.options.forEach(function (o, j) {
        var part = x.compte[j] / x.n;
        d.texte(s, x0, y, 130, hl, o, { taille: 8, valign: 'MIDDLE' });
        if (x.compte[j]) d.rect(s, x0 + 134, y + 4, 110 * part, hl - 8, PRES.C.teal);
        var txt = x.compte[j] + ' (' + pct_(part) + ')';
        if (c) {
          var jc = c.options.indexOf(o);
          if (jc !== -1 && c.n) txt += '  ' + pct_(c.compte[jc] / c.n);
        }
        d.texte(s, x0 + 248, y, 70, hl, txt, { taille: 8, valign: 'MIDDLE', couleur: PRES.C.muted });
        y += hl;
      });
      d.texte(s, x0, y + 2, 310, 16, 'n = ' + x.n, { taille: 8, couleur: PRES.C.muted });
    });
  }
}

/** Classes en lignes, thèmes en colonnes : part favorable, colorée. */
function tableauDeBord_(d, b) {
  var themes = b.themesCollege.map(function (t) { return t.titre; });
  var lignes = b.classes.filter(function (r) { return r.n; });
  var s = d.diapo('Tableau de bord par classe', 'Part favorable (« Très bien » + « Bien ») par thème');
  var cellules = [['Classe', 'Réponses'].concat(themes)];
  var fonds = [[PRES.C.soft, PRES.C.soft].concat(themes.map(function () { return PRES.C.soft; }))];
  lignes.forEach(function (r) {
    var peu = r.n < PRES.PEU_DE_REPONSES;
    cellules.push([r.classe, String(r.n)].concat(themes.map(function (t) {
      var th = r.themes.filter(function (x) { return x.titre === t; })[0];
      return th && th.n ? pct_(th.fav) : '–';
    })));
    fonds.push([PRES.C.blanc, PRES.C.blanc].concat(themes.map(function (t) {
      var th = r.themes.filter(function (x) { return x.titre === t; })[0];
      return peu || !th || !th.n ? PRES.C.gris : couleurFavorable_(th.fav);
    })));
  });
  cellules.push(['Collège', String(b.total)].concat(b.themesCollege.map(function (t) { return pct_(t.fav); })));
  fonds.push([PRES.C.soft, PRES.C.soft].concat(b.themesCollege.map(function (t) { return couleurFavorable_(t.fav); })));
  var largeurs = [54, 50].concat(themes.map(function () { return (PRES.L - 2 * PRES.MARGE - 104) / Math.max(themes.length, 1); }));
  d.tableau(s, PRES.MARGE, 70, cellules, fonds, largeurs, { taille: lignes.length > 12 ? 7 : 8 });
}

function tableauSurveiller_(d, b, surv) {
  var lignes = b.classes.filter(function (r) { return r.n; });
  var cols = surv.slice(0, 8);
  var s = d.diapo('Réponses à surveiller par classe', 'Nombre de familles par classe (sur le nombre de réponses à la question)');
  var cellules = [['Classe'].concat(cols.map(function (x) { return x.libelle + ' : « ' + x.surveiller.join(' », « ') + ' »'; }))];
  var fonds = [[PRES.C.soft].concat(cols.map(function () { return PRES.C.soft; }))];
  lignes.forEach(function (r) {
    var ligne = [r.classe];
    var fond = [PRES.C.blanc];
    cols.forEach(function (x) {
      var st = r.stats.filter(function (y) { return y.id === x.id; })[0];
      ligne.push(st && st.n ? st.nSurveiller + ' / ' + st.n : '–');
      fond.push(st && st.nSurveiller ? '#FBD9C9' : PRES.C.blanc);
    });
    cellules.push(ligne);
    fonds.push(fond);
  });
  var largeurs = [54].concat(cols.map(function () { return (PRES.L - 2 * PRES.MARGE - 54) / cols.length; }));
  d.tableau(s, PRES.MARGE, 70, cellules, fonds, largeurs, { taille: 7 });
}

/** Commentaires regroupés par question, répartis sur autant de diapositives que nécessaire. */
function diaposCommentaires_(d, blocs) {
  var CAR_PAR_LIGNE = 110, LIGNES_MAX = 19;
  var pages = [[]];
  var lignesPage = 0;
  var ajouter = function (item, nb) {
    if (lignesPage + nb > LIGNES_MAX && pages[pages.length - 1].length) { pages.push([]); lignesPage = 0; }
    pages[pages.length - 1].push(item);
    lignesPage += nb;
  };
  blocs.forEach(function (bl) {
    ajouter({ titre: bl.titre }, 2);
    bl.textes.forEach(function (t) {
      var court = t.length > 600 ? t.slice(0, 597) + '…' : t;
      ajouter({ texte: court }, Math.ceil(court.length / CAR_PAR_LIGNE));
    });
  });
  pages.forEach(function (items, p) {
    var s = d.diapo('Commentaires des parents' + (pages.length > 1 ? ' (' + (p + 1) + '/' + pages.length + ')' : ''),
      'Sans les noms · à relire avant toute diffusion');
    var runs = [];
    items.forEach(function (it, k) {
      var fin = k < items.length - 1 ? '\n' : '';
      if (it.titre) runs.push({ t: it.titre + fin, gras: true, couleur: PRES.C.tealDeep });
      else runs.push({ t: '« ' + it.texte + ' »' + fin });
    });
    d.texte(s, PRES.MARGE, 70, PRES.L - 2 * PRES.MARGE, 300, runs, { taille: 9 });
  });
}

/* ---------- Outils ---------- */

function pct_(x) {
  return x === null || x === undefined || isNaN(x) ? '–' : Math.round(x * 100) + ' %';
}

function couleurFavorable_(fav) {
  if (fav === null || fav === undefined) return PRES.C.gris;
  if (fav >= 0.85) return '#B5E89C';
  if (fav >= 0.70) return '#DDF3D0';
  if (fav >= 0.50) return '#FFE7BF';
  return '#FBC9B2';
}

function rgb_(hex) {
  var h = hex.replace('#', '');
  return { red: parseInt(h.slice(0, 2), 16) / 255, green: parseInt(h.slice(2, 4), 16) / 255, blue: parseInt(h.slice(4, 6), 16) / 255 };
}

/* ========================================================================== */
/* Construction des requêtes de l'API Slides                                    */
/* ========================================================================== */

function Deck_(prefixe) {
  this.r = [];
  this.k = 0;
  this.p = prefixe;
  this.nb = 0;
}

Deck_.prototype.requetes = function () { return this.r; };

Deck_.prototype.id = function () { return 'ape_' + this.p + '_' + (++this.k); };

Deck_.prototype.proprietes_ = function (s, x, y, w, h, rotation) {
  var p = {
    pageObjectId: s,
    size: { width: { magnitude: Math.max(w, 1), unit: 'PT' }, height: { magnitude: Math.max(h, 1), unit: 'PT' } },
    transform: { scaleX: 1, scaleY: 1, translateX: x, translateY: y, unit: 'PT' }
  };
  if (rotation) {
    // Rotation autour du centre de la forme.
    var a = rotation * Math.PI / 180, c = Math.cos(a), si = Math.sin(a);
    p.transform = {
      scaleX: c, scaleY: c, shearX: -si, shearY: si, unit: 'PT',
      translateX: x + w / 2 - (c * w / 2 - si * h / 2), translateY: y + h / 2 - (si * w / 2 + c * h / 2)
    };
  }
  return p;
};

/** Nouvelle diapositive avec bandeau, titre, sous-titre et pied de page. Renvoie son id. */
Deck_.prototype.diapo = function (titre, sousTitre, opts) {
  opts = opts || {};
  var s = this.id();
  this.r.push({ createSlide: { objectId: s, insertionIndex: this.nb++, slideLayoutReference: { predefinedLayout: 'BLANK' } } });
  if (!opts.sansBandeau) {
    this.rect(s, 0, 0, 0.18 * PRES.L, 5, PRES.C.sun);
    this.rect(s, 0.18 * PRES.L, 0, 0.70 * PRES.L, 5, PRES.C.teal);
    this.rect(s, 0.88 * PRES.L, 0, 0.12 * PRES.L, 5, PRES.C.leaf);
    this.texte(s, PRES.MARGE, PRES.H - 22, 500, 16, 'APE collège Raymond Queneau · questionnaire parents', { taille: 7, couleur: PRES.C.muted });
    this.texte(s, PRES.L - PRES.MARGE - 60, PRES.H - 22, 60, 16, String(this.nb), { taille: 7, couleur: PRES.C.muted, align: 'END' });
  }
  if (titre) this.texte(s, PRES.MARGE, 16, PRES.L - 2 * PRES.MARGE, 34, titre, { police: PRES.TITRE, taille: 22, gras: true });
  if (sousTitre) this.texte(s, PRES.MARGE, 48, PRES.L - 2 * PRES.MARGE, 18, sousTitre, { taille: 10, couleur: PRES.C.tealDeep, gras: true });
  return s;
};

Deck_.prototype.rect = function (s, x, y, w, h, couleur, opts) {
  var id = this.id();
  this.r.push({ createShape: { objectId: id, shapeType: 'RECTANGLE', elementProperties: this.proprietes_(s, x, y, w, h, opts && opts.rotation) } });
  this.r.push({ updateShapeProperties: {
    objectId: id,
    shapeProperties: { shapeBackgroundFill: { solidFill: { color: { rgbColor: rgb_(couleur) } } }, outline: { propertyState: 'NOT_RENDERED' } },
    fields: 'shapeBackgroundFill.solidFill.color,outline.propertyState'
  } });
  return id;
};

/** Zone de texte. contenu : texte simple, ou liste de morceaux { t, gras, couleur, taille, police }. */
Deck_.prototype.texte = function (s, x, y, w, h, contenu, opts) {
  opts = opts || {};
  var morceaux = typeof contenu === 'string' ? [{ t: contenu }] : contenu;
  var tout = morceaux.map(function (m) { return m.t; }).join('');
  if (!tout) return null;
  var id = this.id();
  this.r.push({ createShape: { objectId: id, shapeType: 'TEXT_BOX', elementProperties: this.proprietes_(s, x, y, w, h) } });
  this.r.push({ insertText: { objectId: id, text: tout } });
  this.r.push({ updateShapeProperties: {
    objectId: id, shapeProperties: { contentAlignment: opts.valign || 'TOP' }, fields: 'contentAlignment'
  } });
  var debut = 0;
  var self = this;
  morceaux.forEach(function (m) {
    if (!m.t) return;
    self.r.push({ updateTextStyle: {
      objectId: id,
      textRange: { type: 'FIXED_RANGE', startIndex: debut, endIndex: debut + m.t.length },
      style: {
        fontFamily: m.police || opts.police || PRES.TEXTE,
        fontSize: { magnitude: m.taille || opts.taille || 12, unit: 'PT' },
        bold: !!(m.gras !== undefined ? m.gras : opts.gras),
        foregroundColor: { opaqueColor: { rgbColor: rgb_(m.couleur || opts.couleur || PRES.C.ink) } }
      },
      fields: 'fontFamily,fontSize,bold,foregroundColor'
    } });
    debut += m.t.length;
  });
  this.r.push({ updateParagraphStyle: {
    objectId: id, textRange: { type: 'ALL' },
    style: { alignment: opts.align || 'START', spaceBelow: { magnitude: opts.espace || 2, unit: 'PT' } },
    fields: 'alignment,spaceBelow'
  } });
  return id;
};

Deck_.prototype.liste = function (s, x, y, w, h, lignes, opts) {
  var id = this.texte(s, x, y, w, h, lignes.join('\n'), Object.assign({ espace: 6 }, opts || {}));
  if (id) this.r.push({ createParagraphBullets: { objectId: id, textRange: { type: 'ALL' }, bulletPreset: 'BULLET_DISC_CIRCLE_SQUARE' } });
  return id;
};

Deck_.prototype.image = function (s, url, x, y, w, h) {
  this.r.push({ createImage: { objectId: this.id(), url: url, elementProperties: this.proprietes_(s, x, y, w, h) } });
};

Deck_.prototype.tableau = function (s, x, y, cellules, fonds, largeurs, opts) {
  var id = this.id();
  var nl = cellules.length, nc = cellules[0].length;
  var hauteur = Math.min(PRES.H - y - 30, nl * 18);
  this.r.push({ createTable: { objectId: id, rows: nl, columns: nc, elementProperties: this.proprietes_(s, x, y, largeurs.reduce(function (a, c) { return a + c; }, 0), hauteur) } });
  var self = this;
  largeurs.forEach(function (w, j) {
    self.r.push({ updateTableColumnProperties: {
      objectId: id, columnIndices: [j], tableColumnProperties: { columnWidth: { magnitude: Math.max(w, 32), unit: 'PT' } }, fields: 'columnWidth'
    } });
  });
  this.r.push({ updateTableBorderProperties: {
    objectId: id, borderPosition: 'ALL',
    tableBorderProperties: { tableBorderFill: { solidFill: { color: { rgbColor: rgb_(PRES.C.trait) } } }, weight: { magnitude: 0.75, unit: 'PT' } },
    fields: 'tableBorderFill.solidFill.color,weight'
  } });
  cellules.forEach(function (ligne, i) {
    ligne.forEach(function (txt, j) {
      var loc = { rowIndex: i, columnIndex: j };
      self.r.push({ updateTableCellProperties: {
        objectId: id, tableRange: { location: loc, rowSpan: 1, columnSpan: 1 },
        tableCellProperties: { tableCellBackgroundFill: { solidFill: { color: { rgbColor: rgb_(fonds[i][j]) } } }, contentAlignment: 'MIDDLE' },
        fields: 'tableCellBackgroundFill.solidFill.color,contentAlignment'
      } });
      if (!txt) return;
      self.r.push({ insertText: { objectId: id, cellLocation: loc, text: txt } });
      self.r.push({ updateTextStyle: {
        objectId: id, cellLocation: loc, textRange: { type: 'ALL' },
        style: { fontFamily: PRES.TEXTE, fontSize: { magnitude: (opts && opts.taille) || 8, unit: 'PT' }, bold: i === 0 || j === 0,
          foregroundColor: { opaqueColor: { rgbColor: rgb_(PRES.C.ink) } } },
        fields: 'fontFamily,fontSize,bold,foregroundColor'
      } });
      if (j > 0) {
        self.r.push({ updateParagraphStyle: {
          objectId: id, cellLocation: loc, textRange: { type: 'ALL' }, style: { alignment: 'CENTER' }, fields: 'alignment'
        } });
      }
    });
  });
  return id;
};
