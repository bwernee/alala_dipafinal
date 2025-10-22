import { Component, OnInit } from '@angular/core';
import { Location } from '@angular/common';
import { Router } from '@angular/router';
import { FirebaseService } from '../../services/firebase.service';
import { Firestore, doc, getDoc } from '@angular/fire/firestore';

interface CaregiverInfo {
  name: string;
  email: string;
  phone?: string;
}

interface PatientInfo {
  name: string;
  age: number;
  gender?: string;
  username?: string;
}

@Component({
  selector: 'app-profile',
  templateUrl: './profile.page.html',
  styleUrls: ['./profile.page.scss'],
  standalone: false
})
export class ProfilePage implements OnInit {
  
  caregiverInfo: CaregiverInfo | null = null;
  patientInfo: PatientInfo | null = null;
  accountCreated: Date | null = null;
  isPatientMode: boolean = false;
  patientId: string = '';

  constructor(
    private location: Location,
    private router: Router,
    private firebaseService: FirebaseService,
    private firestore: Firestore
  ) {}

  ngOnInit() {
    this.loadProfileData();
    this.loadPatientInfo();
    this.checkPatientMode();
  }

  goBack() {
    this.location.back();
  }

  onPatientModeToggle() {
    console.log('Patient mode toggle clicked! Current state:', this.isPatientMode);
    this.isPatientMode = !this.isPatientMode;
    localStorage.setItem('patientMode', this.isPatientMode.toString());
    console.log('New patient mode state:', this.isPatientMode);
    
    // Navigate to home page when switching to patient mode
    if (this.isPatientMode) {
      console.log('Navigating to home page...');
      this.router.navigate(['/home']);
    }
    
    // Dispatch event to notify other components
    window.dispatchEvent(new CustomEvent('patientModeChanged', { 
      detail: { isPatientMode: this.isPatientMode } 
    }));
    console.log('Event dispatched with state:', this.isPatientMode);
  }

  private async loadProfileData() {
    try {
      // Get current user info
      const user = await this.firebaseService.getCurrentUser();
      if (user) {
        this.caregiverInfo = {
          name: user.displayName || 'Caregiver',
          email: user.email || 'No email provided',
          phone: user.phoneNumber || undefined
        };
        
        // Generate patient ID from user UID
        this.patientId = user.uid.substring(0, 8).toUpperCase();
        
        // Get account creation date
        if (user.metadata?.creationTime) {
          this.accountCreated = new Date(user.metadata.creationTime);
        }
      }
    } catch (error) {
      console.error('Error loading profile data:', error);
    }
  }

  private async loadPatientInfo() {
    try {
      // Try to get patient info from local storage first
      const storedPatientInfo = localStorage.getItem('patientDetails');
      if (storedPatientInfo) {
        const parsed = JSON.parse(storedPatientInfo);
        this.patientInfo = {
          name: parsed.name,
          age: parsed.age,
          gender: parsed.sex, // Map 'sex' to 'gender'
          username: parsed.username || undefined
        };
        return;
      }

      // If not in local storage, try to get from Firebase subcollection
      const user = await this.firebaseService.getCurrentUser();
      if (user) {
        const patientDocRef = doc(this.firestore, 'users', user.uid, 'patientInfo', user.uid);
        const patientDoc = await getDoc(patientDocRef);
        
        if (patientDoc.exists()) {
          const patientData = patientDoc.data();
          this.patientInfo = {
            name: patientData['name'],
            age: patientData['age'],
            gender: patientData['sex'], // Map 'sex' to 'gender'
            username: patientData['username'] || undefined
          };
          // Store in local storage for future use
          localStorage.setItem('patientDetails', JSON.stringify(this.patientInfo));
        }
      }
    } catch (error) {
      console.error('Error loading patient info:', error);
    }
  }

  private checkPatientMode() {
    // Check if we're in patient mode
    const patientMode = localStorage.getItem('patientMode');
    this.isPatientMode = patientMode === 'true';
  }
}