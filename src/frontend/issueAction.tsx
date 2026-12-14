/**
 * "Log as decision" in the issue's ••• menu (jira:issueAction). Opens in a modal.
 */
import React from 'react';
import ForgeReconciler, { Button, Inline, Stack } from '@forge/react';
import { view } from '@forge/bridge';
import { LogFromIssue } from './components/LogFromIssue';

const App = () => (
  <Stack space="space.150">
    <LogFromIssue />
    <Inline>
      <Button appearance="subtle" onClick={() => view.close()}>
        Close
      </Button>
    </Inline>
  </Stack>
);

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
