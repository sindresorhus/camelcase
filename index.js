const UPPERCASE = /\p{Uppercase_Letter}/v;
const LOWERCASE = /\p{Lowercase_Letter}/v;
const ALPHABETIC = /\p{Alphabetic}/v;
// A decimal digit in any script, not only ASCII like `\d`. Other \p{Number} characters, such as superscripts and Roman numerals, are not digit runs.
const DIGIT = /\p{Decimal_Number}/v;
// A combining mark belongs to the character before it, so decomposed letters behave like composed ones. A mark at the start of the string stands alone.
const CHARACTER_BOUNDARY = /(?!\p{Mark})/v;
const LEADING_CAPITAL = /^\p{Uppercase_Letter}(?!\p{Mark}*\p{Uppercase_Letter})\p{Mark}*/v;
const SEPARATOR = /[ \-._]/v;
const LEADING_PREFIX = /^[$_]*/v;

// The |$ alternative allows matching at end-of-string, capturing empty string
// This lets SEPARATORS_AND_IDENTIFIER remove trailing separators (e.g., "test-").
//
// A combining mark with no base letter is not an identifier, so `a-́b` comes back unchanged. A mark after a base letter is fine, so decomposed `café-bar` still gives `caféBar`.
const IDENTIFIER = /(?<identifier>[\p{Alphabetic}\p{Number}_]\p{Mark}*|$)/v;

const LEADING_SEPARATORS = new RegExp(`^${SEPARATOR.source}+`, 'v');
// Only start at the beginning of a separator run to avoid quadratic rescanning. The match can still backtrack within the run so `_` can be the identifier in `a-_-!`.
const SEPARATORS_AND_IDENTIFIER = new RegExp(`(?<!${SEPARATOR.source})${SEPARATOR.source}+${IDENTIFIER.source}`, 'gv');
// Check only the preceding digit so the regex never has to backtrack through a digit run.
// If a separator follows the letter and its combining marks, keep the token intact. Reject a following mark so the match cannot backtrack into the marks.
const LETTER_AFTER_NUMBER = /(?<=\p{Decimal_Number})\p{Alphabetic}\p{Mark}*(?![\p{Mark} \-._])/gv;

const preserveCamelCase = (string, toLowerCase, toUpperCase, preserveConsecutiveUppercase) => {
	// Iterate code points with their combining marks, not code units. Letters outside the basic multilingual plane need a surrogate pair, so indexing the string directly would see two meaningless halves per letter.
	const characters = string.split(CHARACTER_BOUNDARY);
	let isLastCharLower = false;
	let isLastCharUpper = false;
	let isLastLastCharUpper = false;
	let isLastLastCharPreserved = false;

	for (let index = 0; index < characters.length; index++) {
		const character = characters[index];

		// A hyphen before the two capitals keeps them together (`userIDs` → `userIds`), whether inserted here or present in the input.
		// Keep this check specific to hyphens for compatibility. Using `SEPARATOR` would change `enable_OAuth` from `enableOAuth` to `enableOauth`.
		// At the lowercase letter in `-IDs`, the hyphen is 3 positions back.
		// Default true for early positions activates the preserveConsecutiveUppercase guard
		isLastLastCharPreserved = index > 2 ? characters[index - 3] === '-' : true;

		if (isLastCharLower && UPPERCASE.test(character)) {
			// FooBar → Foo-Bar (insert separator before uppercase)
			characters.splice(index, 0, '-');
			isLastCharLower = false;
			isLastLastCharUpper = isLastCharUpper;
			isLastCharUpper = true;
			index++;
		} else if (
			isLastCharUpper
			&& isLastLastCharUpper
			&& LOWERCASE.test(character)
			&& (!isLastLastCharPreserved || preserveConsecutiveUppercase)
		) {
			// FOOBar → FOO-Bar
			characters.splice(index - 1, 0, '-');
			isLastLastCharUpper = isLastCharUpper;
			isLastCharUpper = false;
			isLastCharLower = true;
		} else {
			// Letters from scripts without case, like Chinese, count as lowercase, so `用户Id` has a word boundary before `I`.
			isLastCharLower
				= toLowerCase(character) === character
					&& ALPHABETIC.test(character);
			isLastLastCharUpper = isLastCharUpper;
			isLastCharUpper
				= toUpperCase(character) === character
					&& toLowerCase(character) !== character;
		}
	}

	return characters.join('');
};

// Only a lone leading capital is lowercased. Cased characters that are not Uppercase_Letter (titlecase letters, Roman numerals) survive here, while the capitalizeAfterNumber: false path lowercases them.
const preserveConsecutiveUppercase = (input, toLowerCase) => input.replace(LEADING_CAPITAL, match => toLowerCase(match));

const processWithCasePreservation = (input, toLowerCase, shouldPreserveConsecutiveUppercase) => {
	let result = '';
	let wasNumberBefore = false;

	// Iterate code points with their combining marks, not code units (see preserveCamelCase)
	const characters = input.split(CHARACTER_BOUNDARY);

	for (let index = 0; index < characters.length; index++) {
		const character = characters[index];
		const isUpperCase = UPPERCASE.test(character);

		// Mirrors LEADING_CAPITAL: a lone capital at the very start of the string is lowercased, even when preserveConsecutiveUppercase is on.
		const isLoneLeadingCapital = index === 0
			&& isUpperCase
			&& !(index + 1 < characters.length && UPPERCASE.test(characters[index + 1]));

		if (wasNumberBefore && ALPHABETIC.test(character)) {
			// Letter after number - preserve original case
			result += character;
			wasNumberBefore = false;
		} else if (shouldPreserveConsecutiveUppercase && isUpperCase && !isLoneLeadingCapital) {
			// Mirror the capitalizeAfterNumber: true path, which keeps every capital except a lone leading one.
			result += character;
		} else if (DIGIT.test(character)) {
			// Number - keep as-is and track it
			result += character;
			wasNumberBefore = true;
		} else if (SEPARATOR.test(character)) {
			// Separator - keep as-is, and end any digit run, so the next letter is lowercased like any other.
			result += character;
			wasNumberBefore = false;
		} else {
			// Regular character - lowercase it. This goes one character at a time, so U+03A3 never becomes the final sigma, which depends on the surrounding characters.
			result += toLowerCase(character);
			wasNumberBefore = false;
		}
	}

	return result;
};

/*
Core post-processing:
- Collapses separators and uppercases the following identifier character.
- Optionally uppercases the letter following a numeric sequence.

Two-pass strategy prevents conflicts:
1. LETTER_AFTER_NUMBER: handles digit-to-letter transitions
2. SEPARATORS_AND_IDENTIFIER: handles separator-to-identifier transitions

Example: "b2b_registration" with capitalizeAfterNumber: true
- Pass 1: "2b" is followed by "_" (separator), so don't capitalize → "b2b_registration"
- Pass 2: "_r" matches, replace with "R" → "b2bRegistration"
*/
const postProcess = (input, toUpperCase, {capitalizeAfterNumber}) => {
	// When `capitalizeAfterNumber` is false, numbers do not create a word boundary, so pass 1 is skipped entirely.
	// Only the letter matches, so the digits stay unchanged.
	const withNumbers = capitalizeAfterNumber
		? input.replaceAll(LETTER_AFTER_NUMBER, letter => toUpperCase(letter))
		: input;

	return withNumbers.replaceAll(
		SEPARATORS_AND_IDENTIFIER,
		(_, identifier) => toUpperCase(identifier),
	);
};

export default function camelCase(input, options) {
	if (!(typeof input === 'string' || Array.isArray(input))) {
		throw new TypeError('Expected the input to be `string | string[]`');
	}

	options = {
		pascalCase: false,
		preserveConsecutiveUppercase: false,
		...options,
		capitalizeAfterNumber: options?.capitalizeAfterNumber ?? true,
	};

	if (Array.isArray(input)) {
		input = input
			.map(element => element.trim())
			.filter(element => element.length > 0)
			.join('-');
	} else {
		input = input.trim();
	}

	if (input.length === 0) {
		return '';
	}

	// Preserve leading _ and $ as they have semantic meaning
	const leadingPrefix = input.match(LEADING_PREFIX)[0];
	input = input.slice(leadingPrefix.length);

	if (input.length === 0) {
		return leadingPrefix;
	}

	const toLowerCase = options.locale === false
		? string => string.toLowerCase()
		: string => string.toLocaleLowerCase(options.locale);

	const toUpperCase = options.locale === false
		? string => string.toUpperCase()
		: string => string.toLocaleUpperCase(options.locale);

	if (input.length === 1) {
		if (SEPARATOR.test(input)) {
			return leadingPrefix;
		}

		return leadingPrefix + (options.pascalCase
			? toUpperCase(input)
			: toLowerCase(input));
	}

	const hasUpperCase = input !== toLowerCase(input);

	if (hasUpperCase) {
		input = preserveCamelCase(
			input,
			toLowerCase,
			toUpperCase,
			options.preserveConsecutiveUppercase,
		);
	}

	// Strip leading separators eagerly so they do not affect word detection
	input = input.replace(LEADING_SEPARATORS, '');

	// Normalize base casing while preserving intended consecutive uppers
	if (options.capitalizeAfterNumber) {
		// Standard behavior - lowercase everything (or preserve consecutive uppercase)
		input = options.preserveConsecutiveUppercase
			? preserveConsecutiveUppercase(input, toLowerCase)
			: toLowerCase(input);
	} else {
		// Preserve case after numbers (processWithCasePreservation handles preserveConsecutiveUppercase internally)
		input = processWithCasePreservation(input, toLowerCase, options.preserveConsecutiveUppercase);
	}

	if (options.pascalCase) {
		// Uppercase the first code point with its combining marks, including when the letter is astral.
		input = input.replace(/^.\p{Mark}*/sv, character => toUpperCase(character));
	}

	return leadingPrefix + postProcess(input, toUpperCase, options);
}
