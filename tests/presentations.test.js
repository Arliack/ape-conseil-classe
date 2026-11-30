// Présentations Google Slides (Presentations.gs) : calculs et requêtes de l'API, vérifiés sans Google.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aleatoire, chargerAppsScript, questionnaireExemple } from './outils.js';
import { optionsDe } from '../src/lib/questionnaire.js';

const gs = chargerAppsScript();
const brut = (x) => JSON.parse(JSON.stringify(x));

// Questionnaire de départ, avec deux réponses « à surveiller » et une question réservée aux 4e / 3e.
const data = questionnaireExemple();
const q = data.questionnaires.parents;
q.questions.find((x) => x.id === 'difficultes').surveiller = ['Oui'];
q.questions.find((x) => x.id === 'communication').surveiller = ['Pas bien'];
q.questions.find((x) => x.id === 'rattrapage_absence').niveaux = ['4e', '3e'];

// Réponses tirées au hasard, comme si elles venaient de l'onglet Reponses_Parents.
function reponses(nb, graine) {
  const hasard = aleatoire(graine);
  const lignes = [];
  for (let i = 0; i < nb; i++) {
    const classe = data.listes.classes[Math.floor(hasard() * 5)];   // 5 classes seulement
    const l = { classe, nom: 'Prénom Secret' + i, version: 'v1' };
    for (const qu of q.questions.slice(2)) {
      const opts = optionsDe(qu, data);
      if (qu.type === 'texte') l[qu.id] = hasard() < 0.3 ? 'Remarque ' + i : '';
      else if (qu.type === 'choix_multiple') l[qu.id] = opts.filter(() => hasard() < 0.3).join(' ; ');
      else l[qu.id] = opts[Math.floor(hasard() * opts.length)];
      if (qu.type === 'echelle4' && hasard() < 0.3) l[qu.id + '_precision'] = 'Précision ' + i;
    }
    lignes.push(l);
  }
  return lignes;
}

test('statsQuestions_ : échelle, choix, réponses à surveiller, commentaires triés', () => {
  const lignes = [
    { classe: '6e A', integration: 'Très bien', communication: 'Pas bien', difficultes: 'Oui', difficultes_matieres: 'EPS ; Français', a_garder: 'Zèbre' },
    { classe: '6e A', integration: 'Moyen', integration_precision: 'Bruit', communication: 'Bien', difficultes: 'Non', a_garder: 'Atelier' },
    { classe: '6e A', integration: 'Bien', communication: 'Pas bien', difficultes: 'Oui', difficultes_matieres: 'EPS' },
  ];
  const stats = brut(gs.statsQuestions_(data, q, lignes));
  const integ = stats.find((s) => s.id === 'integration');
  assert.deepEqual(integ.eff, [1, 1, 1, 0]);
  assert.equal(integ.n, 3);
  assert.ok(Math.abs(integ.fav - 2 / 3) < 1e-9);
  assert.deepEqual(integ.commentaires, ['(Moyen) Bruit']);
  assert.equal(stats.find((s) => s.id === 'communication').nSurveiller, 2);
  assert.equal(stats.find((s) => s.id === 'difficultes').nSurveiller, 2);
  const mat = stats.find((s) => s.id === 'difficultes_matieres');
  assert.equal(mat.n, 2);
  assert.equal(mat.compte[mat.options.indexOf('EPS')], 2);
  assert.deepEqual(stats.find((s) => s.id === 'a_garder').commentaires, ['Atelier', 'Zèbre']);
  assert.ok(!stats.some((s) => s.id === 'nom' || s.id === 'classe'));

  const themes = brut(gs.statsThemes_(data, stats));
  assert.equal(themes[0].titre, 'Intégration');
  assert.equal(themes[0].n, 3);
});

test('plan : une présentation collège, puis une par classe ayant répondu', () => {
  const plan = brut(gs.preparerPresentations_(data, reponses(60, 7), { date: '30/11/2026', effectifs: { '6e A': 28 } }));
  const classesAvecReponses = new Set(reponses(60, 7).map((l) => l.classe));
  assert.equal(plan.length, 1 + classesAvecReponses.size);
  assert.match(plan[0].titre, /^Synthèse collège/);
  assert.ok(plan.slice(1).every((p) => /^Synthèse \de [A-D] – conseil de classe 30\/11\/2026$/.test(p.titre)));
});

test('requêtes valides pour l\'API Slides, sans aucun nom d\'élève', () => {
  const plan = brut(gs.preparerPresentations_(data, reponses(60, 11), { date: '30/11/2026', effectifs: {} }));
  for (const p of plan) {
    const ids = new Set();
    const pages = new Set();
    const textes = {};
    for (const r of p.requetes) {
      const [type] = Object.keys(r);
      const c = r[type];
      const creation = ['createSlide', 'createShape', 'createImage', 'createTable'].includes(type);
      if (creation) {
        assert.match(c.objectId, /^[a-zA-Z0-9_][a-zA-Z0-9_\-:]{4,49}$/, 'identifiant d\'objet accepté par l\'API');
        assert.ok(!ids.has(c.objectId), 'identifiant unique : ' + c.objectId);
        ids.add(c.objectId);
      }
      if (type === 'createSlide') pages.add(c.objectId);
      if (c.elementProperties) assert.ok(pages.has(c.elementProperties.pageObjectId), 'la diapositive existe avant ses formes');
      if (type === 'insertText') {
        assert.ok(c.text.length > 0, 'pas d\'insertion vide');
        if (!c.cellLocation) textes[c.objectId] = c.text;
      }
      if (type === 'updateTextStyle' && c.textRange.type === 'FIXED_RANGE') {
        const t = textes[c.objectId];
        assert.ok(t !== undefined, 'style appliqué après le texte');
        assert.ok(c.textRange.startIndex >= 0 && c.textRange.endIndex <= t.length && c.textRange.startIndex < c.textRange.endIndex);
      }
      if (c.objectId && !creation) {
        assert.ok(ids.has(c.objectId), `${type} vise un objet créé avant`);
      }
    }
    const json = JSON.stringify(p.requetes);
    assert.ok(!json.includes('Secret'), 'aucun nom dans ' + p.titre);
    assert.ok(p.requetes.filter((r) => r.createSlide).length >= 3);
  }
});

test('commentaires seulement dans les présentations par classe', () => {
  const plan = brut(gs.preparerPresentations_(data, reponses(40, 3), { date: '30/11/2026', effectifs: {} }));
  const contient = (p, motif) => JSON.stringify(p.requetes).includes(motif);
  assert.ok(!contient(plan[0], 'Remarque '), 'pas de texte libre dans la synthèse collège');
  assert.ok(!contient(plan[0], 'Précision '), 'pas de précision dans la synthèse collège');
  assert.ok(plan.slice(1).some((p) => contient(p, 'Remarque ')), 'textes libres dans les classes');
  assert.ok(plan.slice(1).every((p) => contient(p, 'à relire avant toute diffusion')));
});

test('question réservée aux 4e / 3e : absente des diapositives d\'une classe de 6e', () => {
  const lignes = reponses(30, 5).map((l) => ({ ...l, classe: '6e A', rattrapage_absence: '' }));
  const plan = brut(gs.preparerPresentations_(data, lignes, { date: '30/11/2026', effectifs: {} }));
  const libelle = q.questions.find((x) => x.id === 'rattrapage_absence').libelle;
  assert.ok(!JSON.stringify(plan[1].requetes).includes(libelle));
});

test('synthèse collège seule', () => {
  const plan = brut(gs.preparerPresentations_(data, reponses(30, 2), { date: '30/11/2026', effectifs: {}, seulementCollege: true }));
  assert.equal(plan.length, 1);
  assert.match(plan[0].titre, /^Synthèse collège/);
});

test('À surveiller lu dans l\'onglet : remplace la publication, majuscules indifférentes', () => {
  const d = JSON.parse(JSON.stringify(data));
  gs.appliquerSurveiller_(d, { difficultes: ['OUI'], communication: [], integration: ['Pas bien', 'Inconnu'] });
  const qs = d.questionnaires.parents.questions;
  assert.deepEqual(qs.find((x) => x.id === 'difficultes').surveiller, ['Oui']);
  assert.equal(qs.find((x) => x.id === 'communication').surveiller, undefined, 'case vidée = plus surveillé');
  assert.deepEqual(qs.find((x) => x.id === 'integration').surveiller, ['Pas bien'], 'valeur inconnue ignorée');
});

test('propositions « À surveiller » : valeurs non vides', () => {
  for (const [id, v] of Object.entries(gs.SURVEILLER_PROPOSES)) {
    assert.match(id, /^[a-z][a-z0-9_]*$/);
    assert.ok(gs.decouper_(v).length > 0);
  }
});

test('pct_ et couleurs', () => {
  assert.equal(gs.pct_(0.456), '46 %');
  assert.equal(gs.pct_(null), '–');
  assert.equal(gs.couleurFavorable_(0.9), '#B5E89C');
  assert.equal(gs.couleurFavorable_(0.3), '#FBC9B2');
  assert.deepEqual(brut(gs.rgb_('#0C92AB')), { red: 12 / 255, green: 146 / 255, blue: 171 / 255 });
});
