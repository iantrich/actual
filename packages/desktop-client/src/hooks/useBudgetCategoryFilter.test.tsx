import { act } from 'react';
import type { ReactNode } from 'react';

import { initServer } from '@actual-app/core/platform/client/connection';
import type { CategoryGroupEntity } from '@actual-app/core/types/models';
import { renderHook, waitFor } from '@testing-library/react';
import type { Mock } from 'vitest';

import { TestProviders } from '#mocks';
import { envelopeBudget } from '#spreadsheet/bindings';

import { useBudgetCategoryFilter } from './useBudgetCategoryFilter';
import { SpreadsheetProvider } from './useSpreadsheet';

vi.mock(
  '@actual-app/core/platform/client/connection',
  () => import('#mocks/connection'),
);

const cells = new Map<string, number>([
  [envelopeBudget.catBalance('food'), 12000],
  [envelopeBudget.catBalance('rent'), 0],
  [envelopeBudget.catBalance('fun'), -2500],
]);

const categoryGroups = [
  {
    id: 'expenses',
    name: 'Expenses',
    categories: [
      { id: 'food', name: 'Food', group: 'expenses' },
      { id: 'rent', name: 'Rent', group: 'expenses' },
      { id: 'fun', name: 'Fun', group: 'expenses' },
    ],
  },
] satisfies CategoryGroupEntity[];

function wrapper({ children }: { children: ReactNode }) {
  return (
    <TestProviders>
      <SpreadsheetProvider>{children}</SpreadsheetProvider>
    </TestProviders>
  );
}

function renderFilter() {
  return renderHook(
    (props: { categoryGroups: CategoryGroupEntity[] }) =>
      useBudgetCategoryFilter({
        type: 'envelope',
        month: '2026-12',
        showHiddenCategories: false,
        ...props,
      }),
    { wrapper, initialProps: { categoryGroups } },
  );
}

describe('useBudgetCategoryFilter', () => {
  let getCell: Mock<
    (args: {
      sheetName: string;
      name: string;
    }) => Promise<{ name: string; value: number | string }>
  >;

  beforeEach(() => {
    localStorage.clear();
    getCell = vi.fn(async ({ name }: { sheetName: string; name: string }) => ({
      name,
      // An empty cell holds no number, like a category without a goal
      value: cells.get(name) ?? '',
    }));
    initServer({ 'get-cell': getCell });
  });

  it('reads nothing while unfiltered and the menu is closed', async () => {
    const { result } = renderFilter();

    expect(result.current.filter).toBe('all');
    expect(result.current.counts).toBeNull();
    // Let any pending reads start before checking
    await act(() => Promise.resolve());
    expect(getCell).not.toHaveBeenCalled();
  });

  it('counts the matches of every offered filter once the menu opens', async () => {
    const { result } = renderFilter();

    act(() => result.current.setIsMenuOpen(true));

    await waitFor(() =>
      expect(result.current.counts).toEqual({
        all: 3,
        available: 1,
        overspent: 1,
      }),
    );
    // Opening the menu does not filter the budget
    expect(result.current.filteredCategoryIds).toBeNull();
    expect(result.current.isLoading).toBe(false);
  });

  it('keeps a group and category added while filtering on screen', async () => {
    const { result, rerender } = renderFilter();
    act(() => result.current.setFilter('overspent'));
    await waitFor(() =>
      expect(result.current.filteredCategoryIds).toEqual(new Set(['fun'])),
    );
    expect(result.current.addedGroupIds.size).toBe(0);

    rerender({
      categoryGroups: [
        {
          ...categoryGroups[0],
          categories: [
            ...categoryGroups[0].categories,
            { id: 'pets', name: 'Pets', group: 'expenses' },
          ],
        },
        { id: 'travel', name: 'Travel', categories: [] },
      ],
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.filteredCategoryIds).toEqual(
      new Set(['fun', 'pets']),
    );
    expect(result.current.addedGroupIds).toEqual(new Set(['travel']));
    // They are shown, but do not match
    expect(result.current.count).toBe(1);

    // Applying another filter starts afresh
    act(() => result.current.setFilter('available'));
    await waitFor(() =>
      expect(result.current.filteredCategoryIds).toEqual(new Set(['food'])),
    );
    expect(result.current.addedGroupIds.size).toBe(0);
  });

  it('does not mistake categories that load late for added ones', async () => {
    const { result, rerender } = renderFilter();
    rerender({ categoryGroups: [] });
    act(() => result.current.setFilter('overspent'));
    await act(() => Promise.resolve());

    rerender({ categoryGroups });

    await waitFor(() =>
      expect(result.current.filteredCategoryIds).toEqual(new Set(['fun'])),
    );
    expect(result.current.addedGroupIds.size).toBe(0);
  });
});
