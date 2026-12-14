import css from './styles.css?inline';

/** Core's style sheet, added once through the platform (contract 3.2), after the frame's. Without it, nothing is. */
window.platform?.addStyle?.(css);
