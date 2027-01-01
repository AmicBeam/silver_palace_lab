import { beforeEach, expect, test, vi } from 'vitest'
import { createDefaultMemberBuild, SWITCH_CHARACTER_ACTION_ID } from '@sp-lab/engine'
import { useLabStore } from '../src/composables/useLabStore'

vi.mock('../src/workers/engineClient', () => ({ callWorker: vi.fn() }))

const store = useLabStore()
const ally = { id: 'ally', slot: 0, actionId: '1001_10011011_BasicAttack', startTick: 0 }
const enter = { id: 'enter', slot: 3, actionId: '1003_10031101_ChainSkill', startTick: 30 }
const marker = { id: 'switch', slot: 3, actionId: SWITCH_CHARACTER_ACTION_ID, startTick: 60 }
const teammate = { ...ally, id: 'again', startTick: 80 }

beforeEach(() => {
  store.team.value = ['1001', '1509', '1013', '1003'].map((id, slot) => createDefaultMemberBuild(slot, id))
  store.steps.value = [ally, enter, marker, teammate]
  store.rotationSettings.value = { mode: 'opening_cycle', cycleStartTick: enter.startTick }
  store.selectedStepId.value = enter.id
  store.undoStack.value = []
  store.redoStack.value = []
  store.clipboardSteps.value = []
})

test('changing a character drops only its actions and restores them with the build', () => {
  store.copySteps([ally.id, enter.id, marker.id])
  store.replaceTeamCharacter(3, '1014')
  expect(store.steps.value).toEqual([ally, teammate])
  expect(store.clipboardSteps.value).toEqual([ally])
  expect(store.selectedStepId.value).toBeNull()
  expect(store.rotationSettings.value.cycleStartTick).toBeUndefined()

  store.deleteSteps([teammate.id])
  expect(store.undoTeam()).toBe(true)
  expect(store.team.value[3].characterId).toBe('1003')
  expect(store.steps.value).toEqual([ally, enter, marker])
  expect(store.rotationSettings.value.cycleStartTick).toBe(enter.startTick)
  expect(store.selectedStepId.value).toBe(enter.id)
  expect(store.redoTeam()).toBe(true)
  expect(store.team.value[3].characterId).toBe('1014')
  expect(store.steps.value).toEqual([ally])
  store.undo()
  expect(store.steps.value).toEqual([ally, teammate])
})

test('an empty row cannot recover the previous character through paste or timeline undo', () => {
  store.copySteps([enter.id])
  store.deleteSteps([enter.id, marker.id])
  store.replaceTeamCharacter(3, '1014')
  expect(store.pasteStepsAtCursor()).toBe(false)
  store.undo()
  expect(store.steps.value).toEqual([ally, teammate])
  expect(store.rotationSettings.value.cycleStartTick).toBeUndefined()
  store.redo()
  expect(store.steps.value).toEqual([ally, teammate])
})

test('reselecting is a no-op, reordering moves the actions, and removal retains a teammate’s cycle start', () => {
  store.rotationSettings.value.cycleStartTick = teammate.startTick
  store.replaceTeamCharacter(3, '1003')
  expect(store.steps.value).toEqual([ally, enter, marker, teammate])
  store.reorderTeamMember(3, 1)
  expect(store.steps.value.map(step => step.slot)).toEqual([0, 1, 1, 0])
  store.replaceTeamCharacter(1, null)
  expect(store.team.value[1].characterId).toBeNull()
  expect(store.steps.value).toEqual([ally, teammate])
  expect(store.rotationSettings.value.cycleStartTick).toBe(teammate.startTick)
  store.undoTeam()
  store.undoTeam()
  expect(store.steps.value).toEqual([ally, enter, marker, teammate])
})
