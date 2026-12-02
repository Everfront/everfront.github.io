<script lang="ts">
  // One ECharts chart: draws `option`, redraws when it changes, follows the container's
  // width. While `stale`, the previous drawing stays, dimmed, until new data arrives.
  import { onMount } from "svelte";
  import type { EChartsOption } from "echarts";
  import { loadEcharts } from "./echarts";

  let { option, height = 320, label, stale = false }: {
    option: EChartsOption | null;
    height?: number;
    label: string;
    stale?: boolean;
  } = $props();

  let element: HTMLDivElement;
  let chart: ReturnType<(typeof import("echarts/core"))["init"]> | null = $state(null);

  onMount(() => {
    let disposed = false;
    let observer: ResizeObserver | undefined;
    loadEcharts().then((echarts) => {
      if (disposed) return;
      chart = echarts.init(element, null, { renderer: "canvas" });
      observer = new ResizeObserver(() => chart?.resize());
      observer.observe(element);
    });
    return () => {
      disposed = true;
      observer?.disconnect();
      chart?.dispose();
    };
  });

  $effect(() => {
    if (chart && option) chart.setOption(option, { notMerge: true, lazyUpdate: true });
  });
</script>

<div
  class="chart"
  class:stale
  bind:this={element}
  style:height="{height}px"
  role="img"
  aria-label={label}
></div>

<style>
  .chart {
    width: 100%;
    /* while the screen rotates, the canvas keeps its old width until the resize below;
       clipped, it can't widen the page (which makes a phone zoom out and stay zoomed) */
    overflow: hidden;
    transition: opacity 150ms;
  }
  .stale {
    opacity: 0.45;
  }
</style>
