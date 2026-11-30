/**
 * APEX — Typed Backend API Client
 */

import { HealthResponse, Event, EventDetail, Session, RaceResult } from '../types/api';
import { CircuitGeometry, ReplayManifest, ReplayFramesResponse, TelemetryResponse } from '../types/replay';
import {
  SimulationCircuit,
  SimulationRunResult,
  CounterfactualComparisonReport,
} from '../types/simulation';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000/api/v1';

async function fetchJson<T>(endpoint: string, options?: RequestInit): Promise<T> {
  const url = `${API_BASE_URL}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;
  try {
    const res = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options?.headers || {}),
      },
      next: { revalidate: 30 }, // ISR / fetch caching
    });

    if (!res.ok) {
      const errorText = await res.text();
      throw new Error(`API Error [${res.status}] ${res.statusText}: ${errorText}`);
    }

    return (await res.json()) as T;
  } catch (error) {
    console.error(`API request failed for ${url}:`, error);
    throw error;
  }
}

export const apexApi = {
  getHealth: (): Promise<HealthResponse> => fetchJson<HealthResponse>('/health'),

  getEvents: (season?: number): Promise<Event[]> => {
    const query = season ? `?season=${season}` : '';
    return fetchJson<Event[]>(`/events${query}`);
  },

  getEvent: (eventId: number): Promise<EventDetail> => {
    return fetchJson<EventDetail>(`/events/${eventId}`);
  },

  getEventSessions: (eventId: number): Promise<Session[]> => {
    return fetchJson<Session[]>(`/events/${eventId}/sessions`);
  },

  getEventResults: (eventId: number): Promise<RaceResult[]> => {
    return fetchJson<RaceResult[]>(`/events/${eventId}/results`);
  },

  getSession: (sessionId: number): Promise<Session> => {
    return fetchJson<Session>(`/sessions/${sessionId}`);
  },

  // Circuit Geometry
  listCircuits: (): Promise<{ circuit_ref: string; name: string; country: string; validation_status: string }[]> => {
    return fetchJson<{ circuit_ref: string; name: string; country: string; validation_status: string }[]>('/circuits');
  },

  getCircuitGeometry: (circuitRef: string): Promise<CircuitGeometry> => {
    return fetchJson<CircuitGeometry>(`/circuits/${circuitRef}/geometry`);
  },

  // Historical Replay
  getReplayManifest: (sessionId: number): Promise<ReplayManifest> => {
    return fetchJson<ReplayManifest>(`/replay/sessions/${sessionId}/manifest`);
  },

  getReplayFrames: (
    sessionId: number,
    startMs?: number,
    endMs?: number,
    intervalMs: number = 500
  ): Promise<ReplayFramesResponse> => {
    const params = new URLSearchParams();
    if (startMs !== undefined) params.append('start_ms', startMs.toString());
    if (endMs !== undefined) params.append('end_ms', endMs.toString());
    params.append('interval_ms', intervalMs.toString());
    return fetchJson<ReplayFramesResponse>(`/replay/sessions/${sessionId}/frames?${params.toString()}`);
  },

  getReplayTelemetry: (
    sessionId: number,
    driverNumber: number,
    startMs?: number,
    endMs?: number
  ): Promise<TelemetryResponse> => {
    const params = new URLSearchParams();
    params.append('driver_number', driverNumber.toString());
    if (startMs !== undefined) params.append('start_ms', startMs.toString());
    if (endMs !== undefined) params.append('end_ms', endMs.toString());
    return fetchJson<TelemetryResponse>(`/replay/sessions/${sessionId}/telemetry?${params.toString()}`);
  },

  // Simulation & Strategy Dynamics
  getSimulationCircuits: (): Promise<SimulationCircuit[]> => {
    return fetchJson<SimulationCircuit[]>('/simulation/circuits');
  },

  runSimulation: (body: any): Promise<SimulationRunResult> => {
    return fetchJson<SimulationRunResult>('/simulation/runs', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  getSimulationRun: (runId: string): Promise<SimulationRunResult> => {
    return fetchJson<SimulationRunResult>(`/simulation/runs/${runId}`);
  },

  getSimulationJob: (jobId: string): Promise<{
    job_id: string;
    job_type: string;
    status: 'PENDING' | 'RUNNING' | 'COMPLETED' | 'FAILED';
    progress_pct: number;
    result?: any;
    error?: string;
  }> => {
    return fetchJson(`/simulation/jobs/${jobId}`);
  },

  runCounterfactualStrategy: (body: any): Promise<CounterfactualComparisonReport> => {
    return fetchJson<CounterfactualComparisonReport>('/simulation/counterfactual', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },
};
