import {CachedFunction} from 'webext-storage-cache';
import React from 'react';
import {$, $optional} from 'select-dom/strict.js';
import debounceFn from 'debounce-fn';
import SearchIcon from 'octicons-plain-react/Search';
import XIcon from 'octicons-plain-react/X';
import * as pageDetect from 'github-url-detection';

import features from '../feature-manager.js';
import api from '../github-helpers/api.js';
import {buildRepoURL, cacheByRepo} from '../github-helpers/index.js';
import {expectToken} from '../github-helpers/github-token.js';

type Workflow = {
	name: string;
	path: string;
};

const allWorkflows = new CachedFunction('workflow-sidebar-filter', {
	async updater(): Promise<Workflow[]> {
		const workflows: Workflow[] = [];
		for await (const page of api.v3paginated('actions/workflows?per_page=100')) {
			for (const workflow of (page as any).workflows) {
				if (workflow.state !== 'active' || !workflow.path) {
					continue;
				}

				workflows.push({name: workflow.name, path: workflow.path});
			}
		}

		return workflows;
	},
	maxAge: {days: 1},
	staleWhileRevalidate: {days: 10},
	cacheKey: cacheByRepo,
});

async function init(signal: AbortSignal): Promise<false | void> {
	await expectToken();

	const workflows = await allWorkflows.get();
	if (!workflows || workflows.length === 0) {
		return false;
	}

	const navList = $optional('nav[aria-label="Actions Workflows"] ul');
	if (!navList) {
		return;
	}

	const allWorkflowsItem = $optional(':scope > li.ActionListItem', navList);
	const workflowsSection = $optional(':scope > li:has(nav-list-group)', navList);
	if (!allWorkflowsItem || !workflowsSection) {
		return;
	}

	const innerUl = $('ul', workflowsSection);
	const showMoreContainer = $optional('[data-action*="nav-list-group#showMore"]', workflowsSection);
	if (!showMoreContainer) {
		return;
	}

	const originalChildren = [...innerUl.children].map(child => child.cloneNode(true));

	const searchInput = Object.assign(document.createElement('input'), {
		type: 'search',
		placeholder: 'Filter workflows...',
		className: 'form-control subnav-search-input width-full f5 tmp-pr-5',
		ariaLabel: 'Filter workflows',
	});
	searchInput.setAttribute('form', '');

	const clearButton = (
		<button
			type="button"
			className="position-absolute top-0 right-0 mt-2 mr-1 rounded-2 d-block text-center btn-link Link--muted"
			aria-label="Clear filter"
			hidden
		>
			<XIcon className="octicon octicon-x issues-reset-query-icon" />
		</button>
	);

	const searchItem = (
		<li className="p-2">
			<div className="subnav-search m-0 width-full">
				<SearchIcon className="subnav-search-icon" />
				{searchInput}
				{clearButton}
			</div>
		</li>
	);

	workflowsSection.before(searchItem);
	showMoreContainer.hidden = true;

	function restoreOriginal(): void {
		innerUl.replaceChildren(...originalChildren.map(child => child.cloneNode(true)));
	}

	function filterWorkflows(query: string): void {
		if (!query.trim()) {
			restoreOriginal();
			return;
		}

		const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
		const matches = workflows.filter(workflow => {
			const filename = workflow.path.split('/').pop() ?? '';
			return terms.every(term => (workflow.name + ' ' + filename).toLowerCase().includes(term));
		});

		innerUl.replaceChildren(
			...matches.length > 0
				? matches.map(workflow => {
					const filename = workflow.path.split('/').pop() ?? '';
					const href = buildRepoURL('actions/workflows', filename);
					return (
						<li className="ActionListItem">
							<a className="ActionListContent" data-turbo-frame="repo-content-turbo-frame" href={href}>
								<span className="ActionListItem-label ActionListItem-label--truncate">{workflow.name}</span>
							</a>
						</li>
					);
				})
				: [<li className="py-2 px-3"><em className="color-fg-muted">No workflows match your filter.</em></li>],
		);
	}

	const debouncedFilter = debounceFn(() => {
		filterWorkflows(searchInput.value);
	}, {wait: 150});

	searchInput.addEventListener('input', () => {
		clearButton.hidden = searchInput.value === '';
		debouncedFilter();
	}, {signal});

	clearButton.addEventListener('click', () => {
		searchInput.value = '';
		clearButton.hidden = true;
		filterWorkflows('');
		searchInput.focus();
	}, {signal});

	signal.addEventListener('abort', () => {
		searchItem.remove();
		showMoreContainer.hidden = false;
		restoreOriginal();
	});
}

void features.add(import.meta.url, {
	include: [
		pageDetect.isRepositoryActions,
	],
	init,
});

/*

## Test URLs

- Many workflows: https://github.com/nrwl/nx/actions
- Few workflows: https://github.com/refined-github/refined-github/actions

*/
