import { NgTemplateOutlet } from '@angular/common';
import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CounterTile } from './home-counter-tiles';

/** A compact row of counter tiles; a tile with a link leads to its list, the others are plain. */
@Component({
  selector: 'fc-home-counter-list',
  imports: [NgTemplateOutlet, RouterLink],
  templateUrl: './home-counter-list.html',
  styleUrl: './home-counter-list.css',
})
export class HomeCounterList {
  /** The tiles to show. */
  readonly tiles = input.required<readonly CounterTile[]>();
}
