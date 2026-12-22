/**
 * À précharger dans un serveur de test (`node --import`) : son horloge part de `HORLOGE_TEST` et avance
 * normalement. Un jeu daté garde ainsi le même âge, quel que soit le jour où les parcours tournent.
 */
const DateReelle = Date;
const decalage = DateReelle.parse(process.env.HORLOGE_TEST ?? '') - DateReelle.now();
if (Number.isNaN(decalage)) throw new Error('HORLOGE_TEST attend un instant ISO.');

class DateDecalee extends DateReelle {
	constructor(...args: [] | [number]) {
		if (args.length === 0) super(DateDecalee.now());
		else super(...args);
	}

	static override now() {
		return DateReelle.now() + decalage;
	}

	/** Format des dates HTTP, lues par un navigateur qui vit au présent : un cookie naîtrait expiré. */
	override toUTCString() {
		return new DateReelle(this.getTime() - decalage).toUTCString();
	}
}

globalThis.Date = DateDecalee as DateConstructor;
