import { Component, OnInit, ViewChild, ElementRef, ChangeDetectorRef } from '@angular/core';
import { Router } from '@angular/router';
import { FirebaseService } from '../../services/firebase.service';
import { ToastController } from '@ionic/angular';

@Component({
  selector: 'app-progress',
  templateUrl: './progress.page.html',
  styleUrls: ['./progress.page.scss'],
  standalone: false
})
export class ProgressPage implements OnInit {
  @ViewChild('accuracyChart', { static: false }) accuracyChart!: ElementRef;

  selectedPeriod: string = 'today';
  customStartDate: string = '';
  customEndDate: string = '';
  isPatientMode = false;
  
  chart: any;
  chartLoaded = false;
  isLoading = true;

  // Add Firebase connection status properties
  isFirebaseConnected: boolean = false;
  dataSource: string = 'Loading...';

  overallStats = {
    accuracy: 0,
    avgTimePerCard: 0,
    totalCards: 0,
    skippedCards: 0
  };

  categoryStats: any[] = [
    { name: 'People',        icon: '👤', accuracy: 0, cardsPlayed: 0, avgTime: 0 },
    { name: 'Places',        icon: '📍', accuracy: 0, cardsPlayed: 0, avgTime: 0 },
    { name: 'Objects',       icon: '📦', accuracy: 0, cardsPlayed: 0, avgTime: 0 },
    { name: 'Category Match',icon: '🧩', accuracy: 0, cardsPlayed: 0, avgTime: 0 }
  ];

  recentSessions: any[] = [];
  insights: any[] = [];
  hasDataForPeriod: boolean = false;

  // Date range picker state
  isDateRangePickerOpen = false;

  // iOS wheel picker properties
  startMonth: string = '';
  startDay: string = '';
  startYear: string = '';
  endMonth: string = '';
  endDay: string = '';
  endYear: string = '';
  availableYears: number[] = [];
  monthOptions: {name: string, value: string}[] = [];
  dateRangeText: string = 'Select date range';

  constructor(
    private router: Router,
    private firebaseService: FirebaseService,
    private toastController: ToastController,
    private cdr: ChangeDetectorRef
  ) {}

  async ngOnInit() {
    await this.loadChartJS();
    await this.loadProgressData();
    this.generateInsights();
    if (this.chartLoaded) {
      await this.createChart();
    }

    // Initialize compact date picker
    this.initializeDatePicker();
    this.updateDateRangeText();

    // Subscribe to real-time game sessions for live updates
    this.subscribeToGameSessions();

    // Listen for user login events to refresh data
    window.addEventListener('user-logged-in', (e: any) => {
      console.log('Progress page: User logged in event received', e.detail);
      this.loadProgressData();
      this.generateInsights();
      if (this.chartLoaded) {
        this.createChart();
      }
      this.subscribeToGameSessions();
    });
  }

  checkPatientMode() {
    const savedMode = localStorage.getItem('patientMode');
    this.isPatientMode = savedMode === 'true';
  }

  onPatientModeToggle() {
    this.isPatientMode = !this.isPatientMode;
    localStorage.setItem('patientMode', this.isPatientMode.toString());
    
    // Navigate to home page when switching to patient mode
    if (this.isPatientMode) {
      this.router.navigate(['/home']);
    }
    
    // Dispatch event to notify other components
    window.dispatchEvent(new CustomEvent('patientModeChanged', { 
      detail: { isPatientMode: this.isPatientMode } 
    }));
  }

  async loadChartJS() {
    try {
      if ((window as any).Chart) {
        this.chartLoaded = true;
        console.log('📈 Chart.js already loaded');
        return;
      }

      const script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/chart.js';
      script.onload = () => {
        this.chartLoaded = true;
        console.log('📈 Chart.js loaded successfully');
      };
      script.onerror = () => {
        console.error('Failed to load Chart.js');
        this.chartLoaded = false;
      };
      document.head.appendChild(script);
    } catch (error) {
      console.error('Failed to load Chart.js:', error);
      this.chartLoaded = false;
    }
  }

  /**
   * Load progress data (attempt Firebase first, but always set
   * connection flag based on whether Firebase read succeeded).
   */
  async loadProgressData() {
    try {
      console.log(' Loading progress data...');
      this.isLoading = true;

      // Prefer Firebase. Try to get sessions; if call succeeds we treat Firebase as connected,
      // even if it returns zero sessions (that means user has no sessions yet).
      let sessions: any[] = [];
      try {
        sessions = await this.firebaseService.getUserGameSessions();
        this.isFirebaseConnected = true;
        this.dataSource = 'Firebase';
        console.log(`Fetched ${sessions.length} sessions from Firebase`);
      } catch (fbErr) {
        console.warn(' Firebase fetch failed, falling back to cached/local data', fbErr);
        this.isFirebaseConnected = false;
        // fallback to cached data
        sessions = this.firebaseService.getCachedData('gameSessions', []);
        if (!sessions || sessions.length === 0) {
          // last fallback: user-scoped localStorage key
          const uid = localStorage.getItem('userId');
          const localKey = uid ? `gameSessions:${uid}` : 'gameSessions';
          const raw = localStorage.getItem(localKey) || localStorage.getItem('gameSessions') || '[]';
          try { sessions = JSON.parse(raw); } catch { sessions = []; }
          this.dataSource = sessions && sessions.length > 0 ? 'Local Storage' : 'No Data';
        } else {
          this.dataSource = 'Cached Data';
        }
        console.log(`Using ${this.dataSource} (${sessions.length})`);
      }

      // compute stats & chart (respect current selectedPeriod for the cards/stats)
      const filtered = this.filterSessionsByPeriod(sessions || []);
      if (filtered && filtered.length > 0) {
        this.calculateOverallStats(filtered);
        this.calculateCategoryStats(filtered);
        this.loadRecentSessions(filtered);
        this.firebaseService.cacheData('gameSessions', sessions);
        
        // Update Firebase stats with comprehensive data
        try {
          await this.updateFirebaseStats(sessions || []);
          console.log('Firebase stats update completed successfully');
        } catch (error) {
          console.error(' Firebase stats update failed:', error);
        }
      } else {
        // zeroed out if empty
        this.overallStats = { accuracy: 0, avgTimePerCard: 0, totalCards: 0, skippedCards: 0 };
        this.categoryStats.forEach(c => { c.accuracy = 0; c.cardsPlayed = 0; c.avgTime = 0; });
        this.recentSessions = [];
        
        // Still update Firebase with zero stats
        try {
          await this.updateFirebaseStats([]);
          console.log('Firebase stats update completed (zero stats)');
        } catch (error) {
          console.error('Firebase stats update failed (zero stats):', error);
        }
      }

      this.isLoading = false;
    } catch (error) {
      console.error('Error loading progress data:', error);
      this.dataSource = 'Error';
      this.isLoading = false;
    }
  }

  /** Calculate accuracy over different time periods */
  calculateAccuracyOverTime(sessions: any[]) {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const weekAgo = new Date(today.getTime() - 7 * 24 * 60 * 60 * 1000);
    const monthAgo = new Date(today.getTime() - 30 * 24 * 60 * 60 * 1000);

    const calculateAccuracy = (filteredSessions: any[]) => {
      if (filteredSessions.length === 0) return 0;
      const totalQuestions = filteredSessions.reduce((sum, s) => sum + (s.totalQuestions || 0), 0);
      const totalCorrect = filteredSessions.reduce((sum, s) => sum + (s.correctAnswers || 0), 0);
      return totalQuestions > 0 ? Math.round((totalCorrect / totalQuestions) * 100) : 0;
    };

    const todaySessions = sessions.filter(s => {
      const sessionDate = new Date(s.timestamp || s.createdAt || 0);
      return sessionDate >= today;
    });

    const weekSessions = sessions.filter(s => {
      const sessionDate = new Date(s.timestamp || s.createdAt || 0);
      return sessionDate >= weekAgo;
    });

    const monthSessions = sessions.filter(s => {
      const sessionDate = new Date(s.timestamp || s.createdAt || 0);
      return sessionDate >= monthAgo;
    });

    return {
      today: calculateAccuracy(todaySessions),
      week: calculateAccuracy(weekSessions),
      month: calculateAccuracy(monthSessions),
      allTime: calculateAccuracy(sessions)
    };
  }

  /** Manual method to force update Firebase stats (for debugging) */
  async forceUpdateFirebaseStats() {
    try {
      console.log('🔄 Force updating Firebase stats...');
      const sessions = await this.firebaseService.getUserGameSessions();
      console.log('🔄 Retrieved sessions for force update:', sessions.length);
      
      if (sessions.length > 0) {
        this.calculateOverallStats(sessions);
        this.calculateCategoryStats(sessions);
        this.loadRecentSessions(sessions);
        
        await this.updateFirebaseStats(sessions);
        console.log('🔄 Force update completed');
      } else {
        console.log('🔄 No sessions found for force update');
      }
    } catch (error) {
      console.error('Force update failed:', error);
    }
  }

  /** Update Firebase stats document with calculated statistics */
  async updateFirebaseStats(sessions: any[]) {
    try {
      console.log('📊 updateFirebaseStats called with:', {
        isFirebaseConnected: this.isFirebaseConnected,
        sessionsCount: sessions.length,
        overallStats: this.overallStats,
        categoryStatsCount: this.categoryStats.length,
        recentSessionsCount: this.recentSessions.length
      });

      if (!this.isFirebaseConnected) {
        console.log('📊 Firebase not connected, skipping stats update');
        return;
      }

      const accuracyOverTime = this.calculateAccuracyOverTime(sessions);
      console.log('📊 Calculated accuracy over time:', accuracyOverTime);
      
      const statsData = {
        overallStats: this.overallStats,
        categoryStats: this.categoryStats,
        recentSessions: this.recentSessions,
        accuracyOverTime: accuracyOverTime
      };

      console.log('📊 Sending stats data to Firebase:', statsData);
      
      await this.firebaseService.updateUserStats(statsData);

      console.log('📊 Successfully updated Firebase stats');
    } catch (error) {
      console.error('Failed to update Firebase stats:', error);
    }
  }

  calculateOverallStats(sessions: any[]) {
    if (sessions.length === 0) {
      this.overallStats = {
        accuracy: 0,
        avgTimePerCard: 0,
        totalCards: 0,
        skippedCards: 0
      };
      return;
    }

    const totalQuestions = sessions.reduce((sum, s) => sum + (s.totalQuestions || 0), 0);
    const totalCorrect = sessions.reduce((sum, s) => sum + (s.correctAnswers || 0), 0);
    const totalTime = sessions.reduce((sum, s) => sum + (s.totalTime || 0), 0);
    const totalSkipped = sessions.reduce((sum, s) => sum + (s.skipped || 0), 0);

    this.overallStats = {
      accuracy: totalQuestions > 0 ? Math.round((totalCorrect / totalQuestions) * 100) : 0,
      avgTimePerCard: totalQuestions > 0 ? Math.round(totalTime / totalQuestions) : 0,
      totalCards: totalQuestions,
      skippedCards: totalSkipped
    };

    console.log(`📊 Overall Stats: ${totalCorrect}/${totalQuestions} = ${this.overallStats.accuracy}%`);
  }

  calculateCategoryStats(sessions: any[]) {
    // Reset baseline
    this.categoryStats = [
      { name: 'People',        icon: '👤', accuracy: 0, cardsPlayed: 0, avgTime: 0 },
      { name: 'Places',        icon: '📍', accuracy: 0, cardsPlayed: 0, avgTime: 0 },
      { name: 'Objects',       icon: '📦', accuracy: 0, cardsPlayed: 0, avgTime: 0 },
      { name: 'Category Match',icon: '🧩', accuracy: 0, cardsPlayed: 0, avgTime: 0 }
    ];

    const byName = (name: string) => this.categoryStats.find(c => c.name === name)!;

    const accumulate = (catName: string, sArr: any[]) => {
      if (sArr.length === 0) return;
      let totalQuestions = 0, totalCorrect = 0, totalTime = 0;
      sArr.forEach(s => {
        totalQuestions += s.totalQuestions || 0;
        totalCorrect  += s.correctAnswers || 0;
        totalTime     += s.totalTime || 0;
      });
      const row = byName(catName);
      row.cardsPlayed = totalQuestions;
      row.accuracy = totalQuestions > 0 ? Math.round((totalCorrect / totalQuestions) * 100) : 0;
      row.avgTime = totalQuestions > 0 ? Math.round(totalTime / totalQuestions) : 0;
    };

    const norm = (s: any) => (s.category || '').toLowerCase().replace(/\s+/g, '-');
    const peopleSessions  = sessions.filter(s => norm(s) === 'people'  || norm(s) === 'name-that-memory-people');
    const placesSessions  = sessions.filter(s => norm(s) === 'places'  || norm(s) === 'name-that-memory-places');
    const objectsSessions = sessions.filter(s => norm(s) === 'objects' || norm(s) === 'name-that-memory-objects');
    const cmSessions      = sessions.filter(s => norm(s) === 'category-match' || norm(s) === 'categorymatch');

    console.log(`📊 Category stats: people=${peopleSessions.length}, places=${placesSessions.length}, objects=${objectsSessions.length}, cm=${cmSessions.length}`);

    accumulate('People', peopleSessions);
    accumulate('Places', placesSessions);
    accumulate('Objects', objectsSessions);
    accumulate('Category Match', cmSessions);
  }

  loadRecentSessions(sessions: any[]) {
    if (sessions.length === 0) {
      this.recentSessions = [];
      return;
    }

    this.recentSessions = sessions
      .slice() // copy
      .sort((a, b) => new Date(b.timestamp || b.createdAt || 0).getTime() - new Date(a.timestamp || a.createdAt || 0).getTime())
      .slice(0, 5)
      .map(session => ({
        date: new Date(session.timestamp || session.createdAt || Date.now()),
        category: this.formatCategoryName(session.category),
        accuracy: Math.round(((session.correctAnswers || 0) / (session.totalQuestions || 1)) * 100),
        correctAnswers: session.correctAnswers,
        totalQuestions: session.totalQuestions,
        duration: Math.round((session.totalTime || 0) / 60),
        skipped: session.skipped || 0
      }));
  }

  private formatCategoryName(category: string): string {
    if (!category) return 'Unknown';
    if (category.toLowerCase() === 'category-match') return 'Category Match';
    return category.split('-').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
  }

  /** Create the Chart.js chart using computed chart data */
  async createChart() {
    if (!this.accuracyChart || !this.chartLoaded || !(window as any).Chart) {
      console.log('Chart creation skipped - missing requirements');
      return;
    }

    try {
      const ctx = this.accuracyChart.nativeElement.getContext('2d');
      if (!ctx) {
        console.error('Failed to get canvas context');
        return;
      }

      const chartData = await this.getChartData();

      if (this.chart) {
        this.chart.destroy();
      }

      console.log('📈 Creating chart with', chartData.datasets.length, 'datasets');

      this.chart = new (window as any).Chart(ctx, {
        type: 'line',
        data: chartData,
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: {
              display: true,
              position: 'bottom',
              labels: {
                usePointStyle: true,
                pointStyle: 'rect',
                padding: 20,
                font: {
                  size: 11,
                  family: 'Poppins',
                  weight: '500'
                },
                generateLabels: function(chart: any) {
                  const original = (window as any).Chart.defaults.plugins.legend.labels.generateLabels;
                  const labels = original.call(this, chart);
                  
                  // Improve legend for multiple games with better spacing and colors
                  labels.forEach((label: any, index: number) => {
                    label.pointStyle = 'rect';
                    label.pointStyleWidth = 12;  // Slightly larger for better visibility
                    label.pointStyleHeight = 12; // Slightly larger for better visibility
                    
                    // Add better spacing between legend items
                    label.padding = 15;
                    
                    // Ensure consistent colors for game types
                    if (label.text.includes('People')) {
                      label.fillStyle = '#8b5cf6'; // Purple for People
                    } else if (label.text.includes('Places')) {
                      label.fillStyle = '#10b981'; // Green for Places
                    } else if (label.text.includes('Objects')) {
                      label.fillStyle = '#f59e0b'; // Orange for Objects
                    } else if (label.text.includes('Category Match')) {
                      label.fillStyle = '#ef4444'; // Red for Category Match
                    } else if (label.text.includes('Name That Memory')) {
                      label.fillStyle = '#06b6d4'; // Cyan for Name That Memory
                    }
                  });
                  
                  return labels;
                }
              }
            },
            tooltip: {
              mode: 'index',
              intersect: false
            }
          },
          interaction: {
            mode: 'index',
            intersect: false
          },
          scales: {
            y: {
              beginAtZero: true,
              max: 100,
              ticks: {
                callback: function(value: any) {
                  return value + '%';
                }
              }
            }
          },
          elements: {
            line: {
              tension: 0.3,
              borderWidth: 2
            },
            point: {
              radius: 3,
              borderWidth: 2
            }
          }
        }
      });

      console.log('📈 Chart created successfully with', this.chart.data.datasets.length, 'datasets');
      this.chart.data.datasets.forEach((ds: any, idx: number) => {
        console.log(`   Chart dataset ${idx}: ${ds.label} - ${ds.data.length} points, color=${ds.borderColor}, borderWidth=${ds.borderWidth}`);
      });
    } catch (error) {
      console.error('Error creating chart:', error);
    }
  }

  /**
   * Get chart data for current period using Firebase (preferred) or cached/local fallback.
   * Produces labels array and 4 datasets (people, places, objects, category-match).
   */
  async getChartData() {
    console.log(`📈 Getting chart data for period: ${this.selectedPeriod}`);
    try {
      // Fetch sessions (prefer Firebase)
      let sessions: any[] = [];
      try {
        sessions = await this.firebaseService.getUserGameSessions();
        this.isFirebaseConnected = true;
        this.dataSource = 'Firebase';
      } catch (fbErr) {
        console.warn('📈 Firebase sessions fetch failed; using cached/local sessions', fbErr);
        this.isFirebaseConnected = false;
        sessions = this.firebaseService.getCachedData('gameSessions', []);
        if ((!sessions || sessions.length === 0)) {
          const uid = localStorage.getItem('userId');
          const localKey = uid ? `gameSessions:${uid}` : 'gameSessions';
          const raw = localStorage.getItem(localKey) || '[]';
          try { sessions = JSON.parse(raw); } catch { sessions = []; }
        }
      }

      if (!sessions || sessions.length === 0) {
        console.log('📈 No sessions available for chart');
        this.hasDataForPeriod = false;
        
        // Generate labels based on selected period/date range
        let labels: string[] = [];
        
        if (this.selectedPeriod === 'custom' && this.customStartDate && this.customEndDate) {
          // Show custom date range
          const startDate = new Date(this.customStartDate);
          const endDate = new Date(this.customEndDate);
          const daysDiff = Math.ceil((endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24));
          
          if (daysDiff <= 7) {
            // Show individual days
            labels = [];
            for (let i = 0; i <= daysDiff; i++) {
              const date = new Date(startDate);
              date.setDate(startDate.getDate() + i);
              labels.push(date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }));
            }
          } else {
            // Show month/year
            labels = [startDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })];
          }
        } else {
          // Show period-based labels
          switch (this.selectedPeriod) {
            case 'today':
              labels = ['Today'];
              break;
            case 'week':
              labels = ['This Week'];
              break;
            case 'month':
              labels = [new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' })];
              break;
            case 'all':
              labels = ['All Time'];
              break;
            default:
              labels = ['No Data'];
          }
        }
        
        const emptyDataset = (label: string, color: string, pattern: string = 'solid', pointStyle: string = 'circle') => ({
          label,
          data: new Array(labels.length).fill(0),
          borderColor: color,
          backgroundColor: color + '20',
          borderWidth: 3,
          fill: false,
          tension: 0.4,
          pointRadius: 5,
          pointBorderWidth: 3,
          pointBackgroundColor: color,
          pointBorderColor: '#ffffff',
          pointStyle: pointStyle,
          borderDash: pattern === 'dashed' ? [10, 5] : pattern === 'dotted' ? [2, 3] : [],
          spanGaps: true
        });
        
        return {
          labels,
          datasets: [
            emptyDataset('Name That Memory - People', '#8b5cf6', 'solid', 'circle'),
            emptyDataset('Name That Memory - Places', '#10b981', 'dashed', 'rect'),
            emptyDataset('Name That Memory - Objects', '#f59e0b', 'dotted', 'triangle'),
            emptyDataset('Category Match', '#ef4444', 'solid', 'rectRot')
          ]
        } as any;
      }

      // Build labels (date buckets) based on selectedPeriod and available session dates
      const dateRange = this.getChartDateRangeFromSessions(sessions);
      const labels = dateRange.map(d => d.label);

      console.log(`📈 Date range: ${labels.join(', ')}`);
      console.log(`📈 Total sessions to group: ${sessions.length}`);

      // Group sessions into the same bucket keys
      const grouped = this.groupSessionsIntoBuckets(sessions, dateRange);

      // Log grouped sessions
      for (const [key, sArr] of Object.entries(grouped)) {
        console.log(`📈 Bucket ${key}: ${(sArr as any[]).length} sessions`);
      }

      // Category definitions for datasets with improved visual styling
      const cats = [
        { 
          key: 'people', 
          label: 'Name That Memory - People', 
          color: '#8b5cf6', // Purple
          pattern: 'solid',
          pointStyle: 'circle'
        },
        { 
          key: 'places', 
          label: 'Name That Memory - Places', 
          color: '#10b981', // Green
          pattern: 'dashed',
          pointStyle: 'rect'
        },
        { 
          key: 'objects', 
          label: 'Name That Memory - Objects', 
          color: '#f59e0b', // Orange
          pattern: 'dotted',
          pointStyle: 'triangle'
        },
        { 
          key: 'category-match', 
          label: 'Category Match', 
          color: '#ef4444', // Red
          pattern: 'solid',
          pointStyle: 'rectRot'
        }
      ];

      // For each category, build an array of accuracy values aligned with labels
      const datasets = cats.map(cat => {
        const data = dateRange.map((dr, drIdx) => {
          const bucketKey = dr.key;
          const allBucketSessions = grouped[bucketKey] || [];
          const bucketSessions: any[] = allBucketSessions.filter((s: any) => this.isSessionInCategory(s, cat.key));

          console.log(`📈 ${cat.label} - Bucket ${drIdx} (${dr.label}): ${bucketSessions.length} sessions out of ${allBucketSessions.length} total`);

          if (!bucketSessions || bucketSessions.length === 0) return 0;
          const totalCorrect = bucketSessions.reduce((sum, s) => sum + (s.correctAnswers || 0), 0);
          const totalQuestions = bucketSessions.reduce((sum, s) => sum + (s.totalQuestions || 0), 0);
          const accuracy = totalQuestions > 0 ? Math.round((totalCorrect / totalQuestions) * 100) : 0;
          console.log(`   → ${totalCorrect}/${totalQuestions} = ${accuracy}%`);
          return accuracy;
        });

        console.log(`📈 Chart dataset for ${cat.label}: [${data.join(', ')}]`);

        return {
          label: cat.label,
          data,
          borderColor: cat.color,
          backgroundColor: cat.color + '20', // More transparent background
          borderWidth: 3, // Thicker lines for better visibility
          fill: false,
          tension: 0.4, // Smoother curves
          pointRadius: 5, // Larger points
          pointBorderWidth: 3, // Thicker point borders
          pointBackgroundColor: cat.color,
          pointBorderColor: '#ffffff',
          pointStyle: cat.pointStyle, // Different point styles for each dataset
          borderDash: cat.pattern === 'dashed' ? [10, 5] : cat.pattern === 'dotted' ? [2, 3] : [], // Line patterns
          spanGaps: true, // Connect points even when data is missing
          // Add subtle shadow effect
          shadowOffsetX: 2,
          shadowOffsetY: 2,
          shadowBlur: 4,
          shadowColor: cat.color + '40'
        } as any;
      });

      this.hasDataForPeriod = true;
      const chartData = { labels, datasets };
      console.log('📈 Chart data generated with', datasets.length, 'datasets');
      datasets.forEach((ds, idx) => {
        console.log(`   Dataset ${idx}: ${ds.label} - data=[${ds.data.join(', ')}], color=${ds.borderColor}`);
      });
      return chartData;
    } catch (error) {
      console.error('Error generating chart data:', error);
      return { labels: ['Error'], datasets: [] } as any;
    }
  }

  // Decide whether a session belongs to a category key
  private isSessionInCategory(session: any, catKey: string): boolean {
  const c = (session.category || '').toString().toLowerCase().replace(/\s+/g, '-'); // normalize spaces to dash
  if (catKey === 'category-match') {
    return c === 'category-match' || c === 'categorymatch' || c === 'category match';
  } else {
    return c === catKey || c === `name-that-memory-${catKey}`;
  }
}



  /**
   * Build date range buckets based on the selectedPeriod and available sessions.
   * Returns array of { key, label, dateStart, dateEnd }.
   * - key: internal string used to group sessions
   * - label: display label for chart x-axis
   *
   * CHANGED: Removed 'all' handling. Implemented:
   *  - 'today' => last 7 days (labels: Mon, Oct 6)
   *  - 'week'  => last 4 weekly buckets (labels: Week 1..4)
   *  - 'month' => last 4 monthly buckets (labels: Month 1..4)
   */
  private getChartDateRangeFromSessions(sessions: any[]) {
    const now = new Date();
    const buckets: Array<{ key: string; label: string; start: Date; end: Date }> = [];

    // TODAY — show only today's data
if (this.selectedPeriod === 'today') {
  const today = new Date();
  const startDate = new Date(today);
  startDate.setHours(0, 0, 0, 0);
  
  const endDate = new Date(today);
  endDate.setHours(23, 59, 59, 999);

  const key = today.toISOString().split('T')[0];
  const label = today.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }); // e.g., "Sat, Oct 5"
  
  buckets.push({ key, label, start: startDate, end: endDate });
  return buckets;
}


    // WEEK — 4 weekly buckets with only first day as label
if (this.selectedPeriod === 'week') {
  for (let i = 3; i >= 0; i--) {
    const weekEnd = new Date();
    weekEnd.setDate(now.getDate() - (i * 7));
    weekEnd.setHours(23,59,59,999);
    const weekStart = new Date(weekEnd.getTime() - (7 * 24 * 3600 * 1000) + 1);

    const key = `${weekStart.toISOString().split('T')[0]}_${weekEnd.toISOString().split('T')[0]}`;
    const label = weekStart.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }); // e.g., "Mon, Oct 6"
    buckets.push({ key, label, start: weekStart, end: weekEnd });
  }
  return buckets;
}

// MONTH — 4 monthly buckets with month name only
if (this.selectedPeriod === 'month') {
  for (let i = 3; i >= 0; i--) {
    const monthCursor = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const year = monthCursor.getFullYear();
    const month = monthCursor.getMonth();
    const monthStart = new Date(year, month, 1, 0,0,0,0);
    const monthEnd = new Date(year, month + 1, 0, 23,59,59,999); // last day of month

    const key = `${monthStart.getFullYear()}-${String(monthStart.getMonth()+1).padStart(2,'0')}`;
    const label = monthStart.toLocaleDateString('en-US', { month: 'short' }); // e.g., "Aug"
    buckets.push({ key, label, start: monthStart, end: monthEnd });
  }
  return buckets;
}




    // CUSTOM — fallback to day-by-day between selected custom dates
    if (this.selectedPeriod === 'custom') {
      const start = this.customStartDate ? new Date(this.customStartDate) : new Date();
      const end = this.customEndDate ? new Date(this.customEndDate) : new Date();
      // normalize
      start.setHours(0,0,0,0);
      end.setHours(23,59,59,999);
      const cur = new Date(start);
      while (cur <= end) {
        const key = cur.toISOString().split('T')[0];
        const label = cur.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
        buckets.push({ key, label, start: new Date(cur), end: new Date(cur.getTime() + 24*3600*1000 - 1) });
        cur.setDate(cur.getDate() + 1);
      }
      return buckets;
    }

    // Default (fallback): produce last 7 days
    {
      for (let i = 6; i >= 0; i--) {
        const dStart = new Date();
        dStart.setDate(dStart.getDate() - i);
        dStart.setHours(0,0,0,0);
        const dEnd = new Date(dStart.getTime() + 24*3600*1000 - 1);
        const key = dStart.toISOString().split('T')[0];
        const label = dStart.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
        buckets.push({ key, label, start: dStart, end: dEnd });
      }
      return buckets;
    }
  }

  /**
   * Group sessions into the date/month buckets described by dateRange.
   * Returns a map: { bucketKey: [sessions] }
   */
  private groupSessionsIntoBuckets(sessions: any[], dateRange: Array<{ key: string; label: string; start: Date; end: Date }>) {
    const map: Record<string, any[]> = {};
    for (const dr of dateRange) map[dr.key] = [];
    for (const s of sessions) {
      const ts = (s.timestamp || s.createdAt || 0);
      const d = new Date(ts);
      for (const dr of dateRange) {
        if (d >= dr.start && d <= dr.end) {
          map[dr.key].push(s);
          break;
        }
      }
    }
    return map;
  }

  /**
   * Update the existing chart (replace labels + datasets)
   */
  async updateChart() {
    if (!this.chart) {
      await this.createChart();
      return;
    }
    try {
      const chartData = await this.getChartData();

      console.log('📈 Chart updating with', chartData.datasets.length, 'datasets');
      chartData.datasets.forEach((ds: any, idx: number) => {
        console.log(`   Dataset ${idx}: ${ds.label} - [${ds.data.join(', ')}]`);
      });

      // Destroy and recreate the chart to ensure all datasets render properly
      this.chart.destroy();
      await this.createChart();

      console.log('📈 Chart recreated for period:', this.selectedPeriod);
    } catch (error) {
      console.error('Error updating chart:', error);
    }
  }

  getXAxisTitle(): string {
  switch (this.selectedPeriod) {
    case 'today':
      return 'Days';
    case 'week':
      return 'Weeks';
    case 'month':
      return 'Months';
    default:
      return '';
  }
}

  async forceRefresh() {
    console.log('🔄 Force refreshing progress data...');
    try {
      // Clear local cache and reload
      localStorage.removeItem('gameSessions');
      await this.loadProgressData();
      this.generateInsights();
      if (this.chart) {
        await this.updateChart();
      } else if (this.chartLoaded) {
        await this.createChart();
      }
      console.log('Progress data refreshed');
    } catch (error) {
      console.error('Error refreshing progress data:', error);
    }
  }

  generateInsights() {
    this.insights = [];

    if (this.overallStats.accuracy >= 80) {
      this.insights.push({
        icon: '🎯',
        title: 'Excellent Accuracy',
        message: `Great job! Your accuracy of ${this.overallStats.accuracy}% shows strong memory retention.`
      });
    } else if (this.overallStats.accuracy >= 60) {
      this.insights.push({
        icon: '👍',
        title: 'Good Progress',
        message: `You're doing well with ${this.overallStats.accuracy}% accuracy. Keep practicing!`
      });
    } else if (this.overallStats.accuracy > 0) {
      this.insights.push({
        icon: '💪',
        title: 'Keep Practicing',
        message: 'Practice makes perfect! Try focusing on accuracy over speed.'
      });
    }

    if (this.overallStats.avgTimePerCard > 10) {
      this.insights.push({
        icon: '⏰',
        title: 'Take Your Time',
        message: 'No rush! Taking time to think helps with memory formation.'
      });
    }

    if (this.categoryStats.length > 0) {
      const bestCategory = this.categoryStats.reduce((best, current) => current.accuracy > best.accuracy ? current : best);
      if (bestCategory.accuracy > 0) {
        this.insights.push({
          icon: '🌟',
          title: 'Strongest Category',
          message: `You excel at ${bestCategory.name} with ${bestCategory.accuracy}% accuracy!`
        });
      }
    }
  }

  getAccuracyClass(accuracy: number): string {
    if (accuracy >= 80) return 'excellent';
    if (accuracy >= 60) return 'good';
    return 'needs-improvement';
  }

  async exportData() {
    try {
      const allData = {
        overallStats: this.overallStats,
        categoryStats: this.categoryStats,
        recentSessions: this.recentSessions,
        exportDate: new Date().toISOString(),
        source: this.dataSource
      };

      const dataStr = JSON.stringify(allData, null, 2);
      const dataBlob = new Blob([dataStr], { type: 'application/json' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(dataBlob);
      link.download = `progress-report-${new Date().toISOString().split('T')[0]}.json`;
      link.click();
    } catch (error) {
      console.error('Error exporting data:', error);
    }
  }

  // Static method for other pages to save game sessions
  static async saveGameSession(firebaseService: FirebaseService, sessionData: {
  category: string;
  totalQuestions: number;
  correctAnswers: number;
  skipped: number;
  totalTime: number;
  timestamp?: number;
}, progressPageInstance?: ProgressPage) {
  try {
    const sessionWithTimestamp = { ...sessionData, timestamp: sessionData.timestamp || Date.now() };

    // Save to Firebase
    await firebaseService.saveGameSession(sessionWithTimestamp);

    // Save to localStorage as backup
    const uid = localStorage.getItem('userId');
    const key = uid ? `gameSessions:${uid}` : 'gameSessions';
    const sessions = JSON.parse(localStorage.getItem(key) || '[]');
    sessions.push(sessionWithTimestamp);
    localStorage.setItem(key, JSON.stringify(sessions));

    console.log('Game session saved (Firebase + Local Storage)', sessionWithTimestamp);

    // Auto-refresh progress if instance is passed
    if (progressPageInstance) {
      await progressPageInstance.recalculateForCurrentFilter();
    }
  } catch (error) {
    console.error('Error saving game session:', error);
  }
}


  private getDateRangeFromSessions(sessions: any[]) {
  const now = new Date();
  const buckets: Array<{ key: string; label: string; start: Date; end: Date }> = [];

  // TODAY - only today
  if (this.selectedPeriod === 'today') {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const end = new Date();
    end.setHours(23, 59, 59, 999);
    const label = start.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
    buckets.push({ key: start.toISOString().split('T')[0], label, start, end });
    return buckets;
  }

  // WEEK - each week label = first day of that week with sessions
  if (this.selectedPeriod === 'week') {
    const firstSession = sessions
      .map(s => new Date(s.timestamp || s.createdAt || 0))
      .sort((a, b) => a.getTime() - b.getTime())[0] || now;

    let cursor = new Date(firstSession);
    cursor.setHours(0, 0, 0, 0);

    while (cursor <= now) {
      const start = new Date(cursor);
      const end = new Date(start.getTime() + 7 * 24 * 3600 * 1000 - 1);
      const label = start.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      const key = `${start.toISOString().split('T')[0]}_${end.toISOString().split('T')[0]}`;
      buckets.push({ key, label, start, end });
      cursor.setDate(cursor.getDate() + 7);
    }
    return buckets;
  }

  // MONTH - label = month name of sessions
  if (this.selectedPeriod === 'month') {
    const monthsMap: Record<string, { start: Date; end: Date }> = {};
    sessions.forEach(s => {
      const d = new Date(s.timestamp || s.createdAt || 0);
      const key = `${d.getFullYear()}-${d.getMonth()}`;
      if (!monthsMap[key]) {
        const start = new Date(d.getFullYear(), d.getMonth(), 1, 0, 0, 0, 0);
        const end = new Date(d.getFullYear(), d.getMonth() + 1, 1, 0, 0, 0, 0);
        end.setMilliseconds(end.getMilliseconds() - 1);
        monthsMap[key] = { start, end };
      }
    });
    for (const [key, range] of Object.entries(monthsMap)) {
      const label = range.start.toLocaleDateString('en-US', { month: 'short' });
      buckets.push({ key, label, start: range.start, end: range.end });
    }
    return buckets.sort((a, b) => a.start.getTime() - b.start.getTime());
  }

  // CUSTOM/YEAR - use selected dates
  if (this.selectedPeriod === 'custom' || this.selectedPeriod === 'year') {
    const start = this.customStartDate ? new Date(this.customStartDate) : new Date(now.getFullYear(), 0, 1);
    const end = this.customEndDate ? new Date(this.customEndDate) : now;
    buckets.push({ key: 'custom', label: `${start.toLocaleDateString()} - ${end.toLocaleDateString()}`, start, end });
    return buckets;
  }

  return [];
}


  /**
   * getGameSessionData: tries Firebase first, fallback to cached/local.
   * Returns sessions filtered to current selected period.
   */
  async getGameSessionData() {
    try {
      let allSessions: any[] = [];
      try {
        allSessions = await this.firebaseService.getUserGameSessions();
        this.isFirebaseConnected = true;
        this.dataSource = 'Firebase';
      } catch (fbErr) {
        console.warn('getGameSessionData: firebase fetch failed', fbErr);
        this.isFirebaseConnected = false;
        allSessions = this.firebaseService.getCachedData('gameSessions', []);
        if ((!allSessions || allSessions.length === 0)) {
          const uid = localStorage.getItem('userId');
          const localKey = uid ? `gameSessions:${uid}` : 'gameSessions';
          const raw = localStorage.getItem(localKey) || '[]';
          try { allSessions = JSON.parse(raw); } catch { allSessions = []; }
        }
      }
      return this.filterSessionsByPeriod(allSessions);
    } catch (error) {
      console.error('Error getting game session data:', error);
    }
    return [];
  }

  filterSessionsByPeriod(sessions: any[]) {
  // All Time: include all sessions
  if (this.selectedPeriod === 'all') {
    return sessions.slice();
  }
  const dateBuckets = this.getDateRangeFromSessions(sessions); // pass sessions!
  if (!dateBuckets || dateBuckets.length === 0) return [];

  const start = dateBuckets[0].start;
  const end   = dateBuckets[dateBuckets.length - 1].end;

  return sessions.filter(session => {
    const ts = session.timestamp || session.createdAt || 0;
    const sessionDate = new Date(ts);
    return sessionDate >= start && sessionDate <= end;
  });
}


  onPeriodChange() {
    // Recalculate stats and chart for new period
    this.recalculateForCurrentFilter();
  }

  onCustomDateChange() {
    if (this.customStartDate && this.customEndDate) {
      this.recalculateForCurrentFilter();
    }
  }

  togglePatientMode() {
    this.isPatientMode = !this.isPatientMode;
    console.log('Patient mode toggled:', this.isPatientMode);
  }

  private subscribeToGameSessions() {
    try {
      this.firebaseService.subscribeToGameSessions((sessions) => {
        console.log('📊 Progress page: Received real-time game sessions:', sessions.length);
        const filtered = this.filterSessionsByPeriod(sessions);
        this.calculateOverallStats(filtered);
        this.calculateCategoryStats(filtered);
        this.loadRecentSessions(filtered);
        this.updateChart();
      });
    } catch (e) {
      console.error('Failed to subscribe to game sessions:', e);
    }
  }

  /** Recompute stats and chart for the currently selected period */
  private async recalculateForCurrentFilter() {
    const sessions = await this.getGameSessionData();
    this.calculateOverallStats(sessions);
    this.calculateCategoryStats(sessions);
    this.loadRecentSessions(sessions);
    await this.updateChart();
  }

  // Date range picker methods
  toggleDateRangePicker() {
    if (!this.isDateRangePickerOpen) {
      this.openDateRangePicker();
    } else {
      this.closeDateRangePicker();
    }
  }

  closeDateRangePicker() {
    this.isDateRangePickerOpen = false;
    this.removeScrollListeners();
  }

  // Remove scroll event listeners to prevent memory leaks
  removeScrollListeners() {
    const wheelScrolls = document.querySelectorAll('.wheel-scroll');
    wheelScrolls.forEach((scrollElement: any) => {
      if (scrollElement) {
        // Clone the element to remove all event listeners
        const newElement = scrollElement.cloneNode(true);
        scrollElement.parentNode.replaceChild(newElement, scrollElement);
      }
    });
  }

  async applyDateRange() {
    console.log('Apply button clicked - Current dates:', {
      startMonth: this.startMonth,
      startDay: this.startDay,
      startYear: this.startYear,
      endMonth: this.endMonth,
      endDay: this.endDay,
      endYear: this.endYear,
      customStartDate: this.customStartDate,
      customEndDate: this.customEndDate
    });
    
    // Ensure dates are updated before applying
    this.updateCustomDates();
    
    console.log('After updateCustomDates:', {
      customStartDate: this.customStartDate,
      customEndDate: this.customEndDate
    });
    
    // Set period to custom so the period selector shows "Custom" as selected
    this.selectedPeriod = 'custom';
    
    // Close the picker
    this.isDateRangePickerOpen = false;
    
    // Trigger recalculation
    this.onCustomDateChange();
    
    // Force UI update
    this.cdr.detectChanges();
    
    // Force refresh date range text
    setTimeout(() => {
      this.updateDateRangeText();
      this.cdr.detectChanges();
      console.log('Date range text after timeout:', this.dateRangeText);
    }, 100);
    
    // Show confirmation toast
    await this.showConfirmationToast();
  }

  async showConfirmationToast() {
    const toast = await this.toastController.create({
      message: 'Date range saved successfully!',
      duration: 2000,
      position: 'top',
      color: 'success',
      cssClass: 'custom-toast',
      buttons: [
        {
          text: '✓',
          role: 'cancel',
          handler: () => {
            console.log('Toast dismissed');
          }
        }
      ]
    });
    
    await toast.present();
  }

  getDateRangeText(): string {
    console.log('getDateRangeText called with:', {
      customStartDate: this.customStartDate,
      customEndDate: this.customEndDate
    });
    
    if (!this.customStartDate || !this.customEndDate) {
      console.log('No custom dates set, returning default text');
      return 'Select date range';
    }
    
    try {
      // Ensure proper date format (YYYY-MM-DD)
      const startDateStr = this.customStartDate.includes('-') ? this.customStartDate : 
        `${this.customStartDate.slice(0,4)}-${this.customStartDate.slice(4,6)}-${this.customStartDate.slice(6,8)}`;
      const endDateStr = this.customEndDate.includes('-') ? this.customEndDate : 
        `${this.customEndDate.slice(0,4)}-${this.customEndDate.slice(4,6)}-${this.customEndDate.slice(6,8)}`;
      
      console.log('Formatted date strings:', { startDateStr, endDateStr });
      
      const startDate = new Date(startDateStr);
      const endDate = new Date(endDateStr);
      
      // Check if dates are valid
      if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) {
        console.log('Invalid dates detected:', { startDate, endDate });
        return 'Select date range';
      }
      
      const formatDate = (date: Date) => {
        return date.toLocaleDateString('en-US', { 
          month: 'long', 
          day: 'numeric', 
          year: 'numeric' 
        });
      };
      
      const formattedText = `${formatDate(startDate)} - ${formatDate(endDate)}`;
      console.log('Formatted date range text:', formattedText);
      
      return formattedText;
    } catch (error) {
      console.error('Error formatting date range:', error);
      return 'Select date range';
    }
  }

  // Update date range text property
  updateDateRangeText() {
    console.log('updateDateRangeText called with:', {
      customStartDate: this.customStartDate,
      customEndDate: this.customEndDate
    });
    
    if (!this.customStartDate || !this.customEndDate) {
      this.dateRangeText = 'Select date range';
      console.log('No custom dates, setting default text');
      return;
    }
    
    try {
    const startDate = new Date(this.customStartDate);
    const endDate = new Date(this.customEndDate);
      
      // Check if dates are valid
      if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) {
        console.log('Invalid dates detected:', { startDate, endDate });
        this.dateRangeText = 'Select date range';
        return;
      }
    
    const formatDate = (date: Date) => {
      return date.toLocaleDateString('en-US', { 
        month: 'long', 
        day: 'numeric', 
        year: 'numeric' 
      });
    };
    
      this.dateRangeText = `${formatDate(startDate)} - ${formatDate(endDate)}`;
      console.log('Updated dateRangeText to:', this.dateRangeText);
      
    } catch (error) {
      console.error('Error formatting date range:', error);
      this.dateRangeText = 'Select date range';
    }
  }

  // iOS wheel picker methods
  initializeDatePicker() {
    // Generate available years (current year ± 5 years)
    const currentYear = new Date().getFullYear();
    this.availableYears = [];
    for (let i = currentYear - 5; i <= currentYear + 5; i++) {
      this.availableYears.push(i);
    }

    // Set month options
    this.monthOptions = [
      {name: 'January', value: '01'},
      {name: 'February', value: '02'},
      {name: 'March', value: '03'},
      {name: 'April', value: '04'},
      {name: 'May', value: '05'},
      {name: 'June', value: '06'},
      {name: 'July', value: '07'},
      {name: 'August', value: '08'},
      {name: 'September', value: '09'},
      {name: 'October', value: '10'},
      {name: 'November', value: '11'},
      {name: 'December', value: '12'}
    ];

    // Only set default values if they're not already set
    if (!this.startMonth || !this.startDay || !this.startYear) {
      const now = new Date();
      this.startMonth = String(now.getMonth() + 1).padStart(2, '0');
      this.startDay = String(now.getDate()).padStart(2, '0');
      this.startYear = String(now.getFullYear());
      this.endMonth = String(now.getMonth() + 1).padStart(2, '0');
      this.endDay = String(now.getDate()).padStart(2, '0');
      this.endYear = String(now.getFullYear());
    }

    // Update custom dates
    this.updateCustomDates();
  }

  // Method to open date picker with current date
  openDateRangePicker() {
    // Force set current date
    const now = new Date();
    console.log('Setting current date:', now); // Debug log
    
    this.startMonth = String(now.getMonth() + 1).padStart(2, '0');
    this.startDay = String(now.getDate()).padStart(2, '0');
    this.startYear = String(now.getFullYear());
    this.endMonth = String(now.getMonth() + 1).padStart(2, '0');
    this.endDay = String(now.getDate()).padStart(2, '0');
    this.endYear = String(now.getFullYear());
    
    console.log('Start date set to:', this.startMonth, this.startDay, this.startYear); // Debug log
    console.log('End date set to:', this.endMonth, this.endDay, this.endYear); // Debug log
    
    this.initializeDatePicker();
    this.isDateRangePickerOpen = true;
    
    // Scroll to middle of duplicated content after a short delay
    setTimeout(() => {
      this.scrollToMiddle();
    }, 100);
  }

  // Method to scroll to middle of duplicated content for infinite loop effect
  scrollToMiddle() {
    const wheelScrolls = document.querySelectorAll('.wheel-scroll');
    wheelScrolls.forEach((scrollElement: any, index: number) => {
      if (scrollElement) {
        // Calculate the height of one set of items
        const itemHeight = 24; // Height of each wheel-item
        const itemsPerSet = scrollElement.children.length / 3; // Items in one copy
        const oneSetHeight = itemsPerSet * itemHeight;
        
        // Scroll to the middle set (second copy)
        const middlePosition = oneSetHeight;
        scrollElement.scrollTop = middlePosition;
        
        console.log(`Wheel ${index}:`, {
          totalChildren: scrollElement.children.length,
          itemsPerSet,
          oneSetHeight,
          middlePosition
        });
        
        // Add scroll event listener for infinite loop
        this.addInfiniteScrollListener(scrollElement, oneSetHeight);
      }
    });
  }

  // Add infinite scroll behavior to wheel elements
  addInfiniteScrollListener(scrollElement: any, oneSetHeight: number) {
    let isScrolling = false;
    
    scrollElement.addEventListener('scroll', () => {
      if (isScrolling) return;
      
      const scrollTop = scrollElement.scrollTop;
      const scrollHeight = scrollElement.scrollHeight;
      const clientHeight = scrollElement.clientHeight;
      
      console.log('Scroll Debug:', {
        scrollTop,
        scrollHeight,
        clientHeight,
        oneSetHeight,
        middlePosition: oneSetHeight,
        topThreshold: oneSetHeight * 0.5,
        bottomThreshold: oneSetHeight * 2.5
      });
      
      // If scrolled to the top (first copy), jump to middle of second copy
      if (scrollTop <= oneSetHeight * 0.5) {
        isScrolling = true;
        console.log('Jumping to middle from top:', oneSetHeight);
        scrollElement.scrollTop = oneSetHeight;
        setTimeout(() => { isScrolling = false; }, 100);
      }
      // If scrolled to the bottom (third copy), jump to middle of second copy
      else if (scrollTop >= oneSetHeight * 2.5) {
        isScrolling = true;
        console.log('Jumping to middle from bottom:', oneSetHeight);
        scrollElement.scrollTop = oneSetHeight;
        setTimeout(() => { isScrolling = false; }, 100);
      }
    });
  }

  // Wheel picker selection methods
  selectStartMonth(month: string) {
    console.log('selectStartMonth called with:', month);
    this.startMonth = month;
    this.updateCustomDates();
  }

  selectStartDay(day: number) {
    console.log('selectStartDay called with:', day);
    this.startDay = String(day).padStart(2, '0');
    this.updateCustomDates();
  }

  selectStartYear(year: number) {
    console.log('selectStartYear called with:', year);
    this.startYear = String(year);
    this.updateCustomDates();
  }

  selectEndMonth(month: string) {
    console.log('selectEndMonth called with:', month);
    this.endMonth = month;
    this.updateCustomDates();
  }

  selectEndDay(day: number) {
    console.log('selectEndDay called with:', day);
    this.endDay = String(day).padStart(2, '0');
    this.updateCustomDates();
  }

  selectEndYear(year: number) {
    console.log('selectEndYear called with:', year);
    this.endYear = String(year);
    this.updateCustomDates();
  }

  navigateMonth(type: 'start' | 'end', direction: 'prev' | 'next') {
    const isStart = type === 'start';
    const monthField = isStart ? 'startMonth' : 'endMonth';
    const yearField = isStart ? 'startYear' : 'endYear';
    
    let currentMonth = parseInt(this[monthField]);
    let currentYear = parseInt(this[yearField]);
    
    if (direction === 'prev') {
      currentMonth--;
      if (currentMonth < 1) {
        currentMonth = 12;
        currentYear--;
      }
    } else {
      currentMonth++;
      if (currentMonth > 12) {
        currentMonth = 1;
        currentYear++;
      }
    }
    
    this[monthField] = String(currentMonth).padStart(2, '0');
    this[yearField] = String(currentYear);
    
    this.updateCustomDates();
  }

  getDaysInMonth(month: string, year: string): number[] {
    if (!month || !year) return [];
    
    const daysInMonth = new Date(parseInt(year), parseInt(month), 0).getDate();
    const days: number[] = [];
    
    for (let i = 1; i <= daysInMonth; i++) {
      days.push(i);
    }
    
    return days;
  }

  private updateCustomDates() {
    console.log('updateCustomDates called with:', {
      startMonth: this.startMonth,
      startDay: this.startDay,
      startYear: this.startYear,
      endMonth: this.endMonth,
      endDay: this.endDay,
      endYear: this.endYear
    });
    
    if (this.startMonth && this.startDay && this.startYear) {
      this.customStartDate = `${this.startYear}-${this.startMonth}-${this.startDay}`;
      console.log('Updated customStartDate to:', this.customStartDate);
    } else {
      console.log('Start date not complete:', {
        startMonth: this.startMonth,
        startDay: this.startDay,
        startYear: this.startYear
      });
    }
    
    if (this.endMonth && this.endDay && this.endYear) {
      this.customEndDate = `${this.endYear}-${this.endMonth}-${this.endDay}`;
      console.log('Updated customEndDate to:', this.customEndDate);
    } else {
      console.log('End date not complete:', {
        endMonth: this.endMonth,
        endDay: this.endDay,
        endYear: this.endYear
      });
    }
    
    console.log('Final custom dates:', {
      customStartDate: this.customStartDate,
      customEndDate: this.customEndDate
    });
    
    // Update the date range text
    this.updateDateRangeText();
  }

  goBack() {
    // Navigate back to home page
    window.history.back();
  }
}
