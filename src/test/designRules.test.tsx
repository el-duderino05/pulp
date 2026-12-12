// SPDX-License-Identifier: MPL-2.0
import { render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup } from '@testing-library/react';
import { expectDesignRules } from './designRules';

afterEach(cleanup);

const icon = <svg aria-hidden="true" />;
const root = (ui: React.ReactElement) => render(ui).container;

describe('expectDesignRules', () => {
  it('passes with one main button', () => {
    expect(() => expectDesignRules(root(<button className="btn btn-main">Save</button>))).not.toThrow();
  });
  it('throws on two main buttons', () => {
    expect(() => expectDesignRules(root(<div><button className="btn-main">A</button><button className="btn-main">B</button></div>))).toThrow();
  });
  it('throws on a destructive button without an icon', () => {
    expect(() => expectDesignRules(root(<button className="btn-destructive">Delete</button>))).toThrow();
    expect(() => expectDesignRules(root(<button className="btn-destructive">{icon}Delete</button>))).not.toThrow();
  });
  it('throws on an error banner without an icon', () => {
    expect(() => expectDesignRules(root(<div className="banner-error">Oops</div>))).toThrow();
    expect(() => expectDesignRules(root(<div className="banner-error">{icon}Oops</div>))).not.toThrow();
  });
  it('throws on a removed class', () => {
    for (const c of ['btn-primary', 'btn-danger', 'btn-danger-outline', 'btn-white', 'error-banner', 'error']) {
      expect(() => expectDesignRules(root(<p className={c}>x</p>)), c).toThrow();
    }
  });
  it('throws on a button without an accessible name', () => {
    expect(() => expectDesignRules(root(<button className="btn-icon">{icon}</button>))).toThrow();
    expect(() => expectDesignRules(root(<button className="btn-icon" aria-label="Close">{icon}</button>))).not.toThrow();
  });
  it('counts only inside the open dialog when there is one', () => {
    const ok = root(
      <div>
        <button className="btn-main">Page</button>
        <div role="dialog" aria-modal="true"><button className="btn-main">Dialog</button></div>
      </div>,
    );
    expect(() => expectDesignRules(ok)).not.toThrow();
    cleanup();
    const bad = root(
      <div>
        <button className="btn-main">Page</button>
        <div role="dialog" aria-modal="true"><button className="btn-main">A</button><button className="btn-main">B</button></div>
      </div>,
    );
    expect(() => expectDesignRules(bad)).toThrow();
  });
});
