/**
 * One resolver function serves every UI module (ledger page incl. Confluence import, issue panel,
 * issue action, admin page).
 */
import Resolver from '@forge/resolver';
import { defineAdmin } from './admin';
import { defineConfluenceImport } from './confluenceImport';
import { defineGuardrail } from './guardrail';
import { defineLedger } from './ledger';

const resolver = new Resolver();
defineLedger(resolver);
defineGuardrail(resolver);
defineConfluenceImport(resolver);
defineAdmin(resolver);

export const handler = resolver.getDefinitions();
